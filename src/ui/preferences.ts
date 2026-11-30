import type { Lang } from "../domain/types";

export const LANGS: { id: Lang; label: string }[] = [
  { id: "te-IN", label: "తెలుగు" },
  { id: "hi-IN", label: "हिन्दी" },
  { id: "en-IN", label: "English" },
];

export type Workspace =
  | { kind: "account"; id: string }
  | { kind: "guest" }
  | { kind: "legacy" };

export function preference(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function savePreference(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* Optional preference. */ }
}

export function workspacePreferences(workspace: Workspace) {
  const key = (name: string) =>
    workspace.kind === "legacy" ? `sakshi.${name}` :
    workspace.kind === "guest" ? `sakshi.guest.${name}` :
    `sakshi.account.${workspace.id}.${name}`;
  const store = () => workspace.kind === "guest" ? sessionStorage : localStorage;
  return {
    get(name: string) {
      try { return store().getItem(key(name)); } catch { return null; }
    },
    set(name: string, value: string) {
      try { store().setItem(key(name), value); } catch { /* Optional preference. */ }
    },
    remove(name: string) {
      try { store().removeItem(key(name)); } catch { /* Optional preference. */ }
    },
  };
}
