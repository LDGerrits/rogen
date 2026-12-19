import { NextRequest, NextResponse } from 'next/server';
import { isMarkdownPreferred, rewritePath } from 'fumadocs-core/negotiation';
import { docsContentRoute, docsRoute } from '@/lib/shared';

const { rewrite: rewriteDocs } = rewritePath(
  `${docsRoute}{/*path}`,
  `${docsContentRoute}{/*path}/content.md`,
);
const { rewrite: rewriteSuffix } = rewritePath(
  `${docsRoute}{/*path}.md`,
  `${docsContentRoute}{/*path}/content.md`,
);

export default function proxy(request: NextRequest) {
  const result = rewriteSuffix(request.nextUrl.pathname);
  if (result) {
    return NextResponse.rewrite(new URL(result, request.nextUrl));
  }

  // The same URL answers with Markdown by the Accept header, so a cache must
  // keep the two apart.
  const vary = { headers: { Vary: 'Accept' } };
  if (isMarkdownPreferred(request)) {
    if (request.nextUrl.pathname === '/') {
      return NextResponse.rewrite(new URL('/index.md', request.nextUrl), vary);
    }

    const result = rewriteDocs(request.nextUrl.pathname);

    if (result) {
      return NextResponse.rewrite(new URL(result, request.nextUrl), vary);
    }
  }

  return NextResponse.next();
}
