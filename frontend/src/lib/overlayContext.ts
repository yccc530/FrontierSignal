import { createContext } from "react";

export type ReaderOwner = {
  owner: string;
  select: (id: string) => void;
  close: () => void;
  sequence?: string[];
};
export const OverlayContext = createContext<{
  read: (id: string, owner?: ReaderOwner) => void;
  close: (owner?: string) => void;
  command: () => void;
} | null>(null);
