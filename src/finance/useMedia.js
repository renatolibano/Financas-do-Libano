import { useEffect, useState } from "react";

// true quando a media query combina (atualiza ao girar/redimensionar a tela).
export function useMedia(query) {
  const get = () => typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(query).matches;
  const [on, setOn] = useState(get);
  useEffect(() => {
    if (!window.matchMedia) return undefined;
    const m = window.matchMedia(query), h = () => setOn(m.matches);
    h(); m.addEventListener?.("change", h);
    return () => m.removeEventListener?.("change", h);
  }, [query]);
  return on;
}
