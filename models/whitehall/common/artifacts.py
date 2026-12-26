"""Where a run's files are kept: its inputs, its simulations and its document.

With MODELS_ARTIFACT_BUCKET, _ENDPOINT, _ACCESS_KEY_ID and _SECRET_ACCESS_KEY set (and _REGION, when it isn't "auto")
they go to an S3-compatible bucket under `models/`. Otherwise they go to a folder. The backend's store for result
documents works the same way (backend/src/features/election-results/artifact-store.ts).

A file is named by its content, so writing it twice stores it once and nothing is ever replaced.
"""

import gzip
import hashlib
import json
import os
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Protocol

import boto3
import numpy as np
from botocore.config import Config

from whitehall.common.contract import CONTRACT_VERSION, check, dumps

PREFIX = "models"
MISSING = -32768
ENCODING = "int16-le+gzip"


class ArtifactStore(Protocol):
    describe: str
    """For logs. Never a credential."""

    def put(self, kind: str, data: bytes, suffix: str) -> str:
        """Stores one file and returns the key to record: "bucket:models/inputs/<sha256>.json"."""
        ...

    def get(self, key: str) -> bytes: ...


def _name(kind: str, data: bytes, suffix: str) -> str:
    return f"{PREFIX}/{kind}/{hashlib.sha256(data).hexdigest()}.{suffix}"


def _path_in(key: str, scheme: str) -> str:
    """The path of a key this store wrote. A key from anywhere else is refused."""
    found, _, path = key.partition(":")
    if found != scheme or not path.startswith(f"{PREFIX}/") or ".." in path.split("/"):
        raise ValueError(f"{key!r} is not a file of this store")
    return path


def _checked(key: str, data: bytes) -> bytes:
    if hashlib.sha256(data).hexdigest() != Path(key).name.split(".")[0]:
        raise ValueError(f"{key!r} does not hold what was written to it")
    return data


class LocalStore:
    def __init__(self, folder: Path | str):
        self.folder = Path(folder)
        self.describe = f"folder {self.folder}"

    def put(self, kind: str, data: bytes, suffix: str) -> str:
        name = _name(kind, data, suffix)
        path = self.folder / name
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            half = path.with_name(f"{path.name}.{os.getpid()}.part")
            half.write_bytes(data)
            half.replace(path)
        return f"local:{name}"

    def get(self, key: str) -> bytes:
        return _checked(key, (self.folder / _path_in(key, "local")).read_bytes())


class BucketStore:
    def __init__(self, bucket: str, client):
        self.bucket = bucket
        self.client = client
        self.describe = f"bucket {bucket}/{PREFIX}"

    def put(self, kind: str, data: bytes, suffix: str) -> str:
        name = _name(kind, data, suffix)
        content_type = "application/json" if suffix == "json" else "application/octet-stream"
        self.client.put_object(Bucket=self.bucket, Key=name, Body=data, ContentType=content_type)
        return f"bucket:{name}"

    def get(self, key: str) -> bytes:
        return _checked(key, self.client.get_object(Bucket=self.bucket, Key=_path_in(key, "bucket"))["Body"].read())


def store_from_env(folder: Path | str = "out", env: Mapping[str, str] = os.environ) -> ArtifactStore:
    """The bucket when every setting is there, and `folder` when none is. Half a setup is a mistake, so it stops."""
    names = ("BUCKET", "ENDPOINT", "ACCESS_KEY_ID", "SECRET_ACCESS_KEY")
    settings = {name: env.get(f"MODELS_ARTIFACT_{name}") for name in names}
    missing = [f"MODELS_ARTIFACT_{name}" for name, value in settings.items() if not value]
    if len(missing) == len(names):
        return LocalStore(folder)
    if missing:
        raise RuntimeError(f"The bucket's settings are incomplete. Missing: {', '.join(missing)}")
    client = boto3.client(
        "s3",
        endpoint_url=settings["ENDPOINT"],
        region_name=env.get("MODELS_ARTIFACT_REGION") or "auto",
        aws_access_key_id=settings["ACCESS_KEY_ID"],
        aws_secret_access_key=settings["SECRET_ACCESS_KEY"],
        # Checksums only where S3 requires them: not every S3-compatible bucket knows the newer ones.
        config=Config(
            retries={"max_attempts": 5, "mode": "standard"},
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
        ),
    )
    return BucketStore(settings["BUCKET"], client)


# Simulations. 4,000 of them for 56 places are 450 KB before compression, small enough for a browser.


def encode_draws(values: np.ndarray, scale: float) -> bytes:
    """(simulations, columns) as gzipped 16-bit integers of `scale`. NaN is stored as MISSING.

    A margin too small to store keeps its sign, so who won never changes in the rounding.
    """
    values = np.asarray(values, dtype=float)
    stored = np.rint(values / scale)
    stored = np.where((stored == 0) & (values != 0), np.sign(values), stored)
    if np.nanmax(np.abs(stored), initial=0) > 32767:
        raise ValueError(f"A value is too large to store in steps of {scale}")
    whole = np.where(np.isnan(stored), MISSING, stored).astype("<i2")
    return gzip.compress(whole.tobytes(), mtime=0)


def decode_draws(data: bytes, columns: int, scale: float) -> np.ndarray:
    stored = np.frombuffer(gzip.decompress(data), dtype="<i2").reshape(-1, columns)
    return np.where(stored == MISSING, np.nan, stored * scale)


Draws = tuple[Sequence[tuple[str, bool]], np.ndarray, float]
"""The columns as (place, special), the (simulations, columns) values, and the step they are stored in."""


def save_simulations(store: ArtifactStore, run_id: str, seed: int, draws: Mapping[str, Draws]) -> str:
    """Saves each table ("president.margins", ...) and a manifest that lists them. Returns the manifest's key.

    Every table has the same simulations in the same order.
    """
    sims = {len(values) for _, values, _ in draws.values()}
    if len(sims) != 1:
        raise ValueError(f"The tables have different numbers of simulations: {sorted(sims)}")
    files = []
    for name, (columns, values, scale) in draws.items():
        if values.ndim != 2 or values.shape[1] != len(columns):
            raise ValueError(f"{name}: {len(columns)} columns are named, and the values are {values.shape}")
        files.append(
            {
                "name": name,
                "key": store.put("simulations", encode_draws(values, scale), "i16.gz"),
                "encoding": ENCODING,
                "scale": scale,
                "missing": MISSING,
                "columns": [{"place": place, "special": special} for place, special in columns],
            }
        )
    manifest = {
        "contractVersion": CONTRACT_VERSION,
        "runId": run_id,
        "nSims": sims.pop(),
        "seed": str(seed),
        "files": files,
    }
    check(manifest, "simulations")
    return store.put("simulations", dumps(manifest).encode(), "json")


def load_simulations(store: ArtifactStore, manifest_key: str) -> dict[str, tuple[list[tuple[str, bool]], np.ndarray]]:
    """What save_simulations saved, to the precision it was stored in."""
    manifest = json.loads(store.get(manifest_key))
    check(manifest, "simulations")
    return {
        file["name"]: (
            [(c["place"], c["special"]) for c in file["columns"]],
            decode_draws(store.get(file["key"]), len(file["columns"]), file["scale"]),
        )
        for file in manifest["files"]
    }
