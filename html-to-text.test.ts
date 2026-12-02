import { test } from "node:test";
import assert from "node:assert/strict";
import { htmlToText } from "./html-to-text.ts";

test("htmlToText keeps paragraphs, links and entities, drops tags", () => {
  assert.equal(
    htmlToText('<p>Привет &amp; <strong>мир</strong></p>\n<p><a href="https://x.io/1">PR</a> и <a href="https://y.io">https://y.io</a></p><script>alert(1)</script>'),
    "Привет & мир\n\nPR (https://x.io/1) и https://y.io\nalert(1)",
  );
  assert.equal(htmlToText("<ul><li>a</li><li>b</li></ul>"), "• a\n• b");
});
