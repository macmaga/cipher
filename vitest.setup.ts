import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";

// How long `findBy…` and `waitFor` wait. The default second is too short on a busy computer.
configure({ asyncUtilTimeout: 5_000 });
