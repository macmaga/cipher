import { createContext, useContext, type ReactNode } from "react";
import { realClient, type ApiClient } from "./client";

const ClientContext = createContext<ApiClient>(realClient);

export function ClientProvider({ client, children }: { client: ApiClient; children: ReactNode }) {
  return <ClientContext.Provider value={client}>{children}</ClientContext.Provider>;
}

export function useClient(): ApiClient {
  return useContext(ClientContext);
}
