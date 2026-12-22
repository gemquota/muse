// Files snapshot seed — intentionally empty in the published source.
// In Dayne's live hub this file holds an agent-generated snapshot of his
// own workspace file tree (personal data), seeded once into file_entries;
// after that the agent-pushed saveFilesSnapshot refresh owns the data.
// Tuple: [path, type, size, mtime].

export const FILES_SEED_AS_OF = "";
export const FILES_SEED_SOURCE = "empty seed (published source)";
export const FILES_SEED_TOTALS = { files: 0, dirs: 0 };
export const FILES_SEED_ROOTS: Array<{
  root: string;
  filesTotal: number;
  dirsTotal: number;
}> = [];
export const FILES_SEED_ENTRIES: Array<
  [string, "dir" | "file", number | null, string | null]
> = [];
