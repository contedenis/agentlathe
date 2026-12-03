export function dashboardEnabled(): boolean {
  const raw = process.env.DASHBOARD_ENABLED?.trim().toLowerCase();
  return raw !== "false" && raw !== "0";
}
