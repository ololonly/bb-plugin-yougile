import { test } from "node:test";
import assert from "node:assert/strict";
import { htmlToText, textToHtml } from "./html-to-text.ts";

test("htmlToText keeps paragraphs, links and entities, drops tags", () => {
  assert.equal(
    htmlToText('<p>Привет &amp; <strong>мир</strong></p>\n<p><a href="https://x.io/1">PR</a> и <a href="https://y.io">https://y.io</a></p><script>alert(1)</script>'),
    "Привет & мир\n\nPR (https://x.io/1) и https://y.io\nalert(1)",
  );
  assert.equal(htmlToText("<ul><li>a</li><li>b</li></ul>"), "• a\n• b");
});

test("textToHtml escapes, keeps paragraphs and line breaks, links addresses", () => {
  assert.equal(
    textToHtml("a < b & \"c\"\nnext line\n\n\nsee https://x.io/pr/1."),
    '<p>a &lt; b &amp; &quot;c&quot;<br />next line</p>\n<p>see <a href="https://x.io/pr/1">https://x.io/pr/1</a>.</p>',
  );
  assert.equal(textToHtml("  \n "), "");
  assert.equal(textToHtml('<script>alert(1)</script>'), "<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>");
});

test("text survives a save and reload unchanged", () => {
  const text = "Первый абзац\nвторая строка https://github.com/a/b/pull/7\n\nВторой & последний";
  assert.equal(htmlToText(textToHtml(text)), text);
});
