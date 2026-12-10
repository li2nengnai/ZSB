import { useRef } from "react";
import { useLocation } from "react-router-dom";
import type { RouteMotionKind } from "./motion";

const TAB_ORDER = ["/", "/practice", "/mock-exam", "/flashcards"] as const;

export function useRouteMotion(): RouteMotionKind {
  const { pathname } = useLocation();
  const prev = useRef(pathname);
  const kindRef = useRef<RouteMotionKind>("fade");
  if (prev.current !== pathname) {
    const from = TAB_ORDER.indexOf(prev.current as never);
    const to = TAB_ORDER.indexOf(pathname as never);
    kindRef.current =
      pathname === "/" || prev.current === "/" ? "fade"
      : from >= 0 && to >= 0 ? (to > from ? "tab-right" : "tab-left")
      : to < 0 ? "push"
      : "pop";
    prev.current = pathname;
  }
  return kindRef.current;
}
