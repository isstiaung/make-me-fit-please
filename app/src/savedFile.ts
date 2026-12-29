// Small files the app keeps on the phone. The file library's plain `write` finishes later, so a
// file read or an app closed straight after it could find nothing there. These finish before
// they return, and go through a second file so that closing the app half way never leaves half a file.
import { File, Paths } from "expo-file-system";

const at = (name: string) => new File(Paths.document, name);
const fresh = (name: string) => at(`${name}.new`);

/** What was last saved under this name, or null. */
export function readSaved(name: string): string | null {
  try {
    // Only the new file is there if the app was closed between the two steps of a save.
    const file = [at(name), fresh(name)].find((f) => f.exists);
    return file ? file.textSync() : null;
  } catch {
    return null;
  }
}

/** Saves it before returning. False if the phone would not. */
export function writeSaved(name: string, text: string): boolean {
  try {
    const next = fresh(name);
    if (next.exists) {
      // Left by a save that was cut off. If it is all there is, it is put in place, never thrown away.
      if (at(name).exists) next.delete();
      else next.moveSync(at(name));
    }
    next.create();
    next.writeSync(text);
    next.moveSync(at(name), { overwrite: true });
    return true;
  } catch {
    return false;
  }
}

export function deleteSaved(name: string) {
  for (const file of [at(name), fresh(name)]) {
    try {
      if (file.exists) file.delete();
    } catch {
      // Nothing more can be done, and the next save writes over it.
    }
  }
}
