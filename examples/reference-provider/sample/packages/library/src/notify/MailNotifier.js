import { Notifier } from "./Notifier.js";

/** Tells a member by mail. */
export class MailNotifier extends Notifier {
  sent = [];

  notify(member, text) {
    this.sent.push({ to: member, text });
  }
}
