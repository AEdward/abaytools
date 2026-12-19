import { describe, expect, it } from "vitest";
import { t } from "@/i18n";
import { TOPICS, matches, parseBody, topicFor } from "./help";

describe("help", () => {
  it("every guide has a title, search words and text", () => {
    for (const id of TOPICS) for (const k of ["title", "words", "body"]) expect(t(`journal.help.topics.${id}.${k}`)).not.toBe(`journal.help.topics.${id}.${k}`);
  });
  it("turns numbered and dashed lines into lists", () => {
    expect(parseBody("Hi.\n1. One\n2. Two\n- a\nBye.")).toEqual([
      { kind: "text", lines: ["Hi."] },
      { kind: "steps", lines: ["One", "Two"] },
      { kind: "list", lines: ["a"] },
      { kind: "text", lines: ["Bye."] },
    ]);
  });
  it("finds guides by all words and picks the page's guide", () => {
    expect(matches("Balance mt5", "My balance is different from MT5")).toBe(true);
    expect(matches("balance gold", "My balance is different from MT5")).toBe(false);
    expect([topicFor("/challenge"), topicFor("/nope")]).toEqual(["challenge", "start"]);
  });
});
