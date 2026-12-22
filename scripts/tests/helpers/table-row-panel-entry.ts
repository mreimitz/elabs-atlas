// DG-585: the table page and the session seam from one module graph, for the test that the opened
// row names the signed-in person (one React context, so the provider reaches the page).
export { TableAssetView } from "../../../src/managed/tables/table-asset-view";
export { GateSessionProvider } from "../../../src/shell/sign-in-screen";
// The managed client's test seam from that same graph, for a table changed without a server.
export { configureManaged } from "../../../src/managed/store";
