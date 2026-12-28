export class NextResponse extends Response {
  static json(data: unknown, init: ResponseInit = {}): NextResponse {
    const headers = new Headers(init.headers);
    if (!headers.has('content-type')) headers.set('content-type', 'application/json');
    return new NextResponse(JSON.stringify(data), { ...init, headers });
  }
}
export class NextRequest extends Request {
  get nextUrl() { return new URL(this.url); }
}
export const after = (fn: () => unknown) => { setTimeout(() => void fn(), 0); };
