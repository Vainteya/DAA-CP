// Hands a .clab file just downloaded on the Results page to the Restore page,
// so it can be restored with one click instead of being found again in the
// downloads folder. Held in memory only, and taken once.

let pending: File | null = null;

export function handArchiveToRestore(archive: File): void {
  pending = archive;
}

/** The handed-over archive, if there is one; later calls return null. */
export function takeHandedArchive(): File | null {
  const archive = pending;
  pending = null;
  return archive;
}
