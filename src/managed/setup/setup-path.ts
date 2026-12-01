/**
 * DG-401: whether a page address is the setup wizard. The server serves the entry page for
 * `/setup` and `/setup/` alike (any navigation), so both open the wizard; without this the
 * trailing slash opened the app, which asks for a sign-in nobody can give yet. Kept apart from
 * the wizard so the entry script reads it without loading the wizard.
 */
export function isSetupPath(pathname: string): boolean {
  return pathname === "/setup" || pathname === "/setup/";
}
