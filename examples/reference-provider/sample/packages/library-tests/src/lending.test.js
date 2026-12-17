import { Catalog } from "../../library/src/catalog/Catalog.js";
import { LendingDesk } from "../../library/src/lending/LendingDesk.js";
import { MailNotifier } from "../../library/src/notify/MailNotifier.js";
import { lateFee } from "../../library/src/lending/fees.js";

export function lendsABookAndTellsTheMember() {
  const catalog = new Catalog();
  catalog.add("Middlemarch", "George Eliot");
  const notifier = new MailNotifier();
  const desk = new LendingDesk(catalog, notifier);
  desk.lend("Middlemarch", "ada", new Date(2026, 0, 31));
  return notifier.sent.length === 1 && catalog.available().length === 0;
}

export function aLateLoanCostsAFee() {
  const catalog = new Catalog();
  catalog.add("Emma", "Jane Austen");
  const desk = new LendingDesk(catalog, new MailNotifier());
  const loan = desk.lend("Emma", "ada", new Date(2026, 0, 1));
  return lateFee(loan, new Date(2026, 0, 3)) === 1 && desk.takeBack(loan, new Date(2026, 0, 3)) === 1;
}
