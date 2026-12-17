import { Component } from "@angular/core";

/** The orders of the shop, as a list. */
@Component({
  selector: "shop-order-list",
  templateUrl: "./order-list.component.html",
})
export class OrderListComponent {
  orders: string[] = [];

  open(order: string): void {
    console.log(order);
  }
}
