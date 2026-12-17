import { OrderService } from "../../../src/orders/order.service";

export default function UsersPage() {
  return <div>{OrderService.create().status()}</div>;
}
