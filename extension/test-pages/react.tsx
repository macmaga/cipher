import { useState } from "react";
import { createRoot } from "react-dom/client";

/** React keeps its own copy of the values: what it shows is what it would send. */
function Form() {
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <input id="u" value={user} onChange={(e) => setUser(e.target.value)} />
      <input
        id="p"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <output id="kept">{`${user}/${password}`}</output>
    </form>
  );
}

createRoot(document.getElementById("root")!).render(<Form />);
