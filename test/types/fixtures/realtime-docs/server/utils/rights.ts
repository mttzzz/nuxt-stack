/** The rights of many people in one go, as a project's `customSession` reads them for one. */
export const rightsOf = (ids: readonly string[]): Promise<Map<string, string[]>> =>
  Promise.resolve(new Map(ids.map((id) => [id, []])))
