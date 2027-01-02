import { createSignal, onCleanup } from "solid-js";
import type { Result } from "./result";

// Loads a value for as long as the component lives. An answer counts only when no newer load has started.
// `onLoad` runs with each answer that counts, before the component sees it.
export function createLoader<T>(fetchResult: () => Promise<Result<T>>, onLoad?: (loaded: Result<T>) => void) {
  const [result, setResult] = createSignal<Result<T>>();
  let isLeft = false;
  let generation = 0;
  const load = async () => {
    const request = ++generation;
    const loaded = await fetchResult();
    if (isLeft || request !== generation) return;
    onLoad?.(loaded);
    setResult(loaded);
  };
  void load();
  onCleanup(() => {
    isLeft = true;
  });

  const value = () => {
    const loaded = result();
    return loaded?.ok ? loaded.value : null;
  };
  const problem = () => {
    const loaded = result();
    return loaded && !loaded.ok ? loaded : null;
  };
  return { load, value, problem };
}
