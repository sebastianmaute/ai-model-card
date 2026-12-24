"use client";

import { useEffect, useRef } from "react";

const QUESTION = "Leave this page? What you changed here is not saved yet.";

/** The link that a click would open in this tab, or null. */
function followedLink(event: MouseEvent): HTMLAnchorElement | null {
  const isPlain = event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
  if (!isPlain || !link || link.target === "_blank" || link.hasAttribute("download")) return null;
  // The browser itself asks before it opens another website.
  return link.origin === window.location.origin ? link : null;
}

/** The Navigation API, as far as it is used here. TypeScript does not know it yet. */
type NavigationEvent = Event & Readonly<{ navigationType: string }>;
const navigation = (): EventTarget | undefined => (window as Window & { navigation?: EventTarget }).navigation;

type UnsavedChanges = Readonly<{ markChanged: () => void; markSaved: () => void }>;

/** Asks before someone leaves a page with changes, by a link, the Back button, reloading or closing the tab. */
export function useUnsavedChanges(): UnsavedChanges {
  const hasChanges = useRef(false);

  useEffect(() => {
    const maySwitch = (): boolean => {
      if (hasChanges.current && !window.confirm(QUESTION)) return false;
      hasChanges.current = false;
      return true;
    };
    const onUnload = (event: BeforeUnloadEvent) => {
      if (hasChanges.current) event.preventDefault();
    };
    // Before Next.js sees the click, because it changes pages without loading them.
    const onClick = (event: MouseEvent) => {
      if (!followedLink(event) || maySwitch()) return;
      event.preventDefault();
      event.stopPropagation();
    };
    // Back and Forward. Browsers without this interface do not ask.
    const onNavigate = (event: Event) => {
      if ((event as NavigationEvent).navigationType === "traverse" && event.cancelable && !maySwitch()) event.preventDefault();
    };
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onClick, { capture: true });
    navigation()?.addEventListener("navigate", onNavigate);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("click", onClick, { capture: true });
      navigation()?.removeEventListener("navigate", onNavigate);
    };
  }, []);

  return {
    markChanged: () => {
      hasChanges.current = true;
    },
    markSaved: () => {
      hasChanges.current = false;
    },
  };
}
