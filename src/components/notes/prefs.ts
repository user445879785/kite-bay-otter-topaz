import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { SortBy } from "@/lib/notes-index";
import type { Mode } from "./editor";

/** What is open and how it looks, on this device only. The notes themselves are in the store, and sync. */
interface NotesPrefs {
  tabs: string[];
  active: number;
  mode: Exclude<Mode, "source">;
  sort: SortBy;
  open: string[];
  /** Folders made before anything is in them: a folder is otherwise only its notes' paths. */
  folders: string[];
  bookmarks: string[];
  recent: string[];
  /** "" = the folder most daily notes are in. */
  daily: string;
  template: string;
  set(p: Partial<Omit<NotesPrefs, "set">>): void;
}

export const useNotesPrefs = create<NotesPrefs>()(
  persist(
    (set) => ({
      tabs: [], active: 0, mode: "live", sort: "name", open: [], folders: [], bookmarks: [], recent: [], daily: "", template: "",
      set: (p) => set(p),
    }),
    { name: "soma-notes-ui", version: 1 },
  ),
);
