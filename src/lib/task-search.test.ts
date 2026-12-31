import { describe, expect, it } from "vitest";

import {
  isUsableDate,
  appliedSearch,
  emptySearch,
  isReversed,
  inbox,
  parseSearchParams,
  searchTasksSchema,
  toSearchParams,
  withKnownIds,
  type TaskSearch,
} from "./task-search";

const one = "0198a000-0000-7000-8000-000000000001";
const two = "0198a000-0000-7000-8000-000000000002";

const parse = (query: string) => parseSearchParams(new URLSearchParams(query));

const full: TaskSearch = {
  text: "milk Brötchen 100% a&b=c",
  projects: [one, inbox],
  tags: [one, two],
  priorities: ["low", "high"],
  status: "all",
  due: "today",
  dueFrom: "2027-01-01",
  dueTo: "2027-02-01",
  sort: "title",
  order: "desc",
};

describe("the search in the address", () => {
  it("is empty without a search", () => {
    expect(toSearchParams(emptySearch).toString()).toBe("");
    expect(toSearchParams({}).toString()).toBe("");
    expect(parse("")).toEqual(emptySearch);
  });

  it("comes back as it was", () => {
    expect(parseSearchParams(toSearchParams(full))).toEqual(full);
  });

  it("has a fixed order, whatever the order of its parts", () => {
    const address =
      `q=a+b&project=${one}&project=inbox&tag=${one}&tag=${two}&priority=low&priority=high` +
      "&status=completed&due=none&from=2027-01-01&to=2027-01-02&sort=priority&order=asc";
    const shuffled = address.split("&").reverse().join("&");
    expect(toSearchParams(parse(shuffled)).toString()).toBe(address);
  });

  it.each([
    "status=open",
    "sort=due",
    "order=asc",
    "sort=priority&order=desc",
    "q=+++",
    "project=&tag=&priority=&from=&due=",
  ])("leaves the default %j out", (query) => {
    expect(toSearchParams(parse(query)).get("order")).toBeNull();
    expect(toSearchParams(parse(query)).get("status")).toBeNull();
    expect([...toSearchParams(parse(query)).keys()].filter((key) => key !== "sort")).toEqual([]);
  });

  it("drops what it does not know, without an error", () => {
    const nonsense =
      "foo=1&limit=5000&offset=-1&status=done&sort=size&order=up&due=soon&priority=urgent" +
      "&project=home&tag=inbox&tag=1&from=2027-02-30&to=tomorrow&__proto__=x";
    expect(parse(nonsense)).toEqual(emptySearch);
    expect(toSearchParams(parse(nonsense)).toString()).toBe("");
    expect(parse(`priority=urgent&priority=high&tag=x&tag=${one.toUpperCase()}`)).toMatchObject({
      priorities: ["high"],
      tags: [one],
    });
  });

  it("keeps a range that ends before it starts, and applies neither end", () => {
    const reversed = { ...emptySearch, dueFrom: "2027-02-01", dueTo: "2027-01-01" };
    expect(parse("from=2027-02-01&to=2027-01-01")).toEqual(reversed);
    expect(toSearchParams(reversed).toString()).toBe("from=2027-02-01&to=2027-01-01");
    expect(isReversed(reversed)).toBe(true);
    expect(appliedSearch(reversed)).toEqual(emptySearch);
    const day = { ...reversed, dueTo: reversed.dueFrom };
    expect(appliedSearch(day)).toEqual(day);
  });

  it("cuts a search text to what the service accepts", () => {
    expect(parse(`q=${"a+".repeat(30)}`).text).toBe(Array(10).fill("a").join(" "));
    expect(parse(`q=${"x".repeat(500)}`).text).toBe("x".repeat(200));
    expect(parse(`q=milk+${"x".repeat(500)}`).text).toBe("milk");
    expect(parse("q=a%00b").text).toBe("ab");
    // Not between the halves of a character.
    expect(parseSearchParams({ q: `${"x".repeat(199)}😀` }).text).toBe("x".repeat(199));
  });

  it("reads the search params of a page", () => {
    expect(
      parseSearchParams({ q: ["milk", "bread"], tag: [two, one], status: "all", x: undefined }),
    ).toEqual({ ...emptySearch, text: "milk", tags: [one, two], status: "all" });
  });

  it("is always accepted by the service", () => {
    const hostile = `q=${"é+".repeat(150)}&${`tag=${one}&`.repeat(80)}from=0000-01-01`;
    expect(searchTasksSchema.safeParse(parse(hostile)).success).toBe(true);
  });

  it("can lose projects and tags that no longer exist", () => {
    const search = { ...emptySearch, projects: [one, two, inbox], tags: [one, two] };
    expect(withKnownIds(search, { projectIds: [two], tagIds: [one] })).toMatchObject({
      projects: [two, inbox],
      tags: [one],
    });
  });
});

describe("isUsableDate", () => {
  it("takes a whole date, not one that is still being typed", () => {
    expect(isUsableDate("2027-03-15")).toBe(true);
    for (const value of ["", "0002-03-15", "0202-03-15", "2027-02-30", "2027-03"]) {
      expect(isUsableDate(value), value).toBe(false);
    }
  });
});

describe("searchTasksSchema", () => {
  const fields = (input: object) =>
    searchTasksSchema.safeParse(input).error?.issues.map((issue) => issue.path.join("."));

  it("fills in the defaults", () => {
    expect(searchTasksSchema.parse({})).toEqual({ ...emptySearch, exclude: [], limit: 50, offset: 0 });
    expect(searchTasksSchema.parse({ sort: "created" }).order).toBe("desc");
  });

  it.each([
    [{ text: "a ".repeat(11) }, "text"],
    [{ text: "x".repeat(201) }, "text"],
    [{ text: "a\0" }, "text"],
    [{ limit: 101 }, "limit"],
    [{ offset: -1 }, "offset"],
    [{ projects: ["home"] }, "projects.0"],
    [{ dueFrom: "2027-02-01", dueTo: "2027-01-01" }, "dueTo"],
  ])("names the field of %j", (input, field) => {
    expect(fields(input)).toEqual([field]);
  });
});
