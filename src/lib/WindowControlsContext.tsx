import { createContext, useContext, type ReactNode } from "react";
import { createWindowControls, type WindowControls } from "./window";

const WindowControlsContext = createContext<WindowControls>(createWindowControls());

export function WindowControlsProvider({
  controls,
  children,
}: {
  controls: WindowControls;
  children: ReactNode;
}) {
  return (
    <WindowControlsContext.Provider value={controls}>{children}</WindowControlsContext.Provider>
  );
}

export function useWindowControls(): WindowControls {
  return useContext(WindowControlsContext);
}
