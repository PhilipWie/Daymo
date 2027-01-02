// The client of the app, in a module of its own, so that tests can put one with
// their own server in its place.
import { createOpenRouter, type OpenRouter } from "./openrouter";

const openRouter = createOpenRouter();

export const getOpenRouter = (): OpenRouter => openRouter;
