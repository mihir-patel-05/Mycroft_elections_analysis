import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { PrismaClient } from '@prisma/client';
import { testDatabase } from '../utils/test-database.js';

const testDatabaseUrl = testDatabase('TEST_DATABASE_URL');
// The service reads through the shared client, so it must be the test database.
process.env.DATABASE_URL = testDatabaseUrl || process.env.DATABASE_URL || 'postgresql://unused:unused@localhost:5432/unused';

// A cycle no real sync uses, so the test never touches real rows.
const CYCLE = 2086;
const LEFT = 'H6ZZ86001';
const RUNNING = 'H6ZZ86002';
let db: PrismaClient;
let service: typeof import('./election.service.js');

async function cleanUp() {
  await db.candidateElection.deleteMany({ where: { election: { cycle: CYCLE } } });
  await db.election.deleteMany({ where: { cycle: CYCLE } });
  await db.candidate.deleteMany({ where: { candidateId: { in: [LEFT, RUNNING] } } });
}

before(async () => {
  service = await import('./election.service.js');
  ({ prisma: db } = await import('../config/database.js'));
  if (testDatabaseUrl) await cleanUp();
});

after(async () => {
  if (testDatabaseUrl) await cleanUp();
  await db.$disconnect();
});

test('a candidate list far shorter than the stored links looks wrong', () => {
  assert.equal(service.tooManyStaleLinks(0, 0, 0), false, 'a new cycle has nothing to lose');
  assert.equal(service.tooManyStaleLinks(3, 3, 0), true, 'an empty list');
  assert.equal(service.tooManyStaleLinks(1400, 1500, 100), true);
  assert.equal(service.tooManyStaleLinks(60, 1500, 1440), false, 'candidates who dropped out');
  assert.equal(service.tooManyStaleLinks(2, 3, 1), false, 'a handful');
});

test('links stay when no candidate is active, and go when only that candidate left', { skip: !testDatabaseUrl }, async () => {
  const candidate = (candidateId: string, candidateStatus: string) => ({
    candidateId, name: candidateId, office: 'H', state: 'CA', district: '01', cycles: [CYCLE], electionYears: [CYCLE], activeThrough: CYCLE, candidateStatus,
  });
  await db.candidate.create({ data: candidate(LEFT, 'P') });
  const election = await db.election.create({
    data: { state: 'CA', district: '01', officeType: 'HOUSE', electionType: 'GENERAL', cycle: CYCLE, electionDate: new Date('2086-11-05') },
  });
  await db.candidateElection.create({ data: { candidateId: LEFT, electionId: election.id, result: 'PENDING' } });
  const linked = async () => (await db.candidateElection.findMany({ where: { election: { cycle: CYCLE } } })).map((link) => link.candidateId);

  assert.equal((await service.electionService.generateElections(CYCLE)).errors, 1);
  assert.deepEqual(await linked(), [LEFT]);

  await db.candidate.create({ data: candidate(RUNNING, 'C') });
  assert.equal((await service.electionService.generateElections(CYCLE)).errors, 0);
  assert.deepEqual(await linked(), [RUNNING]);
});
