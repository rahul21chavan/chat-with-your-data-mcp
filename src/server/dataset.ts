import shopSql from '../data/shop.sql';
import type { Source } from '../worker/protocol';

export interface Dataset {
  title: string;
  /** What the data is, for the assistant. */
  about: string;
  /** What the business words mean. Empty for data we know nothing about. */
  definitions: string[];
  /** The SQL refers to dates, so the assistant needs to know when "now" is. */
  today: string | null;
  source: Source;
}

export const SHOP: Dataset = {
  title: 'Trailhead Outfitters',
  about:
    'Trailhead Outfitters is a fictional outdoor-gear shop. The data is synthetic: products, customers and reviews, and orders from January 2025 to June 2026.',
  definitions: [
    "A sale is an order whose status is 'delivered' or 'shipped'. Cancelled and returned orders are not sales.",
    'Revenue = SUM(order_items.quantity * order_items.unit_price * (1 - order_items.discount)), over sales only.',
    'Profit = SUM(order_items.quantity * (order_items.unit_price * (1 - order_items.discount) - products.unit_cost)), over sales only.',
    'Units sold = SUM(order_items.quantity), over sales only.',
    'Order counts by status, channel or customer include every order, unless the question says "sales".',
    "A customer's name is first_name || ' ' || last_name.",
    'products.is_active is 1 for active products and 0 for discontinued ones.',
    'All money is in US dollars.',
  ],
  today: '2026-06-30',
  source: { kind: 'sql', sql: shopSql },
};
