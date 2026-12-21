import { createContext, useContext, type ReactNode } from "react";
import { createWindowStyleApi, type WindowStyleApi } from "./windowStyle";

const WindowStyleApiContext = createContext<WindowStyleApi>(createWindowStyleApi());

export function WindowStyleApiProvider({
  api,
  children,
}: {
  api: WindowStyleApi;
  children: ReactNode;
}) {
  return <WindowStyleApiContext.Provider value={api}>{children}</WindowStyleApiContext.Provider>;
}

export function useWindowStyleApi(): WindowStyleApi {
  return useContext(WindowStyleApiContext);
}
