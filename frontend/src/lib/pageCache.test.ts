import { beforeEach, describe, expect, it } from "vitest"
import { clearPageCache, deletePageCache, getPageCache, setPageCache } from "./pageCache"

describe("pageCache", () => {
  beforeEach(() => {
    clearPageCache()
  })

  it("stores, retrieves, deletes, and clears in-memory entries", () => {
    expect(getPageCache("notes:hub")).toBeUndefined()
    setPageCache("notes:hub", { notes: [1, 2] })
    expect(getPageCache<{ notes: number[] }>("notes:hub")).toEqual({ notes: [1, 2] })

    deletePageCache("notes:hub")
    expect(getPageCache("notes:hub")).toBeUndefined()

    setPageCache("analytics:hub", { ok: true })
    clearPageCache()
    expect(getPageCache("analytics:hub")).toBeUndefined()
  })
})
