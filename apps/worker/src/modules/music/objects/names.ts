// A person's song library object.
export const libraryName = (userId: string) => `library:${userId}`;
/** The library object that holds a group's shared list; `group` is the group's own object name. */
export const groupLibraryName = (group: string) => `library:group:${group}`;
