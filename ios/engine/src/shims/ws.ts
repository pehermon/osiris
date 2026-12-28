/** Ships come straight to the app over its own socket; the bundled route only supplies the ports. */
export default class Never { on() { return this; } send() {} close() {} }
