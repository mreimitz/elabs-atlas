/** All reader content is embedded in the published snapshot; never fetch local APIs. */
export async function readDocumentation(): Promise<string> {
  return "";
}
