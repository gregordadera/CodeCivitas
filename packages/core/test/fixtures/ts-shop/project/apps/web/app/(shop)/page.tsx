import { Button } from "@shop/ui";
import { OrderService, calculateTotal } from "../../src/orders/order.service";

export default function ShopPage() {
  const service = OrderService.create();
  service.add("a");
  return <div>{Button({ label: String(calculateTotal([1, 2])) })}</div>;
}
