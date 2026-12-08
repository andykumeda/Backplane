import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "../src/components/markdown";

test("untrusted markdown permits clickable HTTPS, strips active HTML and prevents remote image requests", () => {
  const input = [
    "[Source](https://example.org/report)",
    "https://example.org/another",
    "[unsafe](javascript:alert%281%29)",
    "[unsafe](http://example.org/)",
    "![Attachment](https://example.org/tracker.png)",
    '<img src="https://example.org/log" onerror="alert(1)">',
    "<script>alert(1)</script>",
  ].join("\n\n");
  const html = renderToStaticMarkup(
    createElement(Markdown, { children: input }),
  );
  assert.match(html, /href="https:\/\/example.org\/report"/);
  assert.match(html, /href="https:\/\/example.org\/another"/);
  assert.doesNotMatch(html, /<img|<script|onerror=|javascript:|href="http:/i);
});
