/** What every part of the 2028 view that needs the forecast says until there is one. */
export const FORECAST_SOON = "Forecasting features will be released soon";

/** Shown in place of a forecast. It never shows a number, a map or a chart that could be read as one. */
export const ComingSoon = () => <p className="nodata" role="status">{FORECAST_SOON}</p>;
