// @vitest-environment jsdom
import { act, render, cleanup } from "@testing-library/react";
import { useCallback, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLoad, useLoadOnce } from "../lib/use-load";

/** BR-06: the refactored loading hooks under initial load, fast changes, unmount and errors. */

afterEach(() => cleanup());

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

function Loader({ query, load }: { query: string; load: (query: string) => unknown }) {
  const run = useCallback(() => load(query), [load, query]);
  useLoad(run);
  return null;
}

describe("useLoad", () => {
  it("loads once after the first render", async () => {
    const load = vi.fn();
    render(<Loader query="a" load={load} />);
    expect(load).not.toHaveBeenCalled(); // deferred: never during render
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith("a");
  });

  it("rapid input changes run only the latest load", async () => {
    const load = vi.fn();
    const view = render(<Loader query="a" load={load} />);
    view.rerender(<Loader query="ab" load={load} />);
    view.rerender(<Loader query="abc" load={load} />);
    await flush();
    expect(load.mock.calls.map((call) => call[0])).toEqual(["abc"]);
  });

  it("a load queued just before unmount does not run", async () => {
    const load = vi.fn();
    const view = render(<Loader query="a" load={load} />);
    view.unmount();
    await flush();
    expect(load).not.toHaveBeenCalled();
  });

  it("a failing load is logged, not thrown", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const load = vi.fn(async () => { throw new Error("red caída"); });
    render(<Loader query="a" load={load} />);
    await flush();
    await flush();
    expect(errors).toHaveBeenCalledWith("LOAD_FAILED", "red caída");
  });

  it("state set by the load renders (no synchronous setState in the effect)", async () => {
    function Panel() {
      const [items, setItems] = useState<string[]>([]);
      const load = useCallback(async () => setItems(["uno", "dos"]), []);
      useLoad(load);
      return <p>{items.length ? items.join(",") : "cargando"}</p>;
    }
    const view = render(<Panel />);
    expect(view.container.textContent).toBe("cargando");
    await flush();
    expect(view.container.textContent).toBe("uno,dos");
  });
});

describe("useLoadOnce", () => {
  it("loads on mount only, even when the function identity changes", async () => {
    const first = vi.fn();
    const second = vi.fn();
    function Once({ load }: { load: () => unknown }) {
      useLoadOnce(load);
      return null;
    }
    const view = render(<Once load={first} />);
    await flush();
    view.rerender(<Once load={second} />);
    await flush();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });
});
