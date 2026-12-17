/** Tells a member something. Subclasses say how. */
export class Notifier {
  notify(member, text) {
    throw new Error("A notifier must say how it notifies");
  }
}
