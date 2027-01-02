import { useState } from "react";

/** A choice this device remembers, as a string. */
export function useSetting(key, initial) {
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(key) ?? initial;
    } catch {
      return initial;
    }
  });
  const change = (next) => {
    setValue(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      /* storage is full or switched off: remembered until a reload */
    }
  };
  return [value, change];
}
