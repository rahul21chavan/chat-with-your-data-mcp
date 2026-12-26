export interface Example {
  question: string;
  args: { title: string; sql: string; chart_type?: string; format?: string; x?: string; y?: string[]; series?: string };
}

const SALES = `FROM order_items oi
JOIN orders o ON o.order_id = oi.order_id
JOIN products p ON p.product_id = oi.product_id`;
const REVENUE = 'SUM(oi.quantity * oi.unit_price * (1 - oi.discount))';
const SOLD = "o.status IN ('delivered', 'shipped')";

export const EXAMPLES: Example[] = [
  {
    question: 'Which products sold the most last month?',
    args: {
      title: 'Units sold by product, June 2026',
      sql: `SELECT p.name AS product, SUM(oi.quantity) AS units_sold
${SALES}
WHERE ${SOLD}
  AND strftime('%Y-%m', o.order_date) = '2026-06'
GROUP BY p.name
ORDER BY units_sold DESC, product
LIMIT 10`,
    },
  },
  {
    question: 'How has revenue changed over time?',
    args: {
      title: 'Revenue by month',
      format: 'currency',
      sql: `SELECT strftime('%Y-%m', o.order_date) AS month, ROUND(${REVENUE}, 2) AS revenue
${SALES}
WHERE ${SOLD}
GROUP BY month
ORDER BY month`,
    },
  },
  {
    question: 'Compare revenue and profit for each category.',
    args: {
      title: 'Revenue and profit by category',
      format: 'currency',
      sql: `SELECT c.name AS category,
  ROUND(${REVENUE}, 2) AS revenue,
  ROUND(SUM(oi.quantity * (oi.unit_price * (1 - oi.discount) - p.unit_cost)), 2) AS profit
${SALES}
JOIN categories c ON c.category_id = p.category_id
WHERE ${SOLD}
GROUP BY c.name
ORDER BY revenue DESC`,
    },
  },
  {
    question: 'Are people moving from web to mobile?',
    args: {
      title: 'Orders by channel, per quarter',
      sql: `SELECT strftime('%Y', order_date) || '-Q' || ((strftime('%m', order_date) + 2) / 3) AS quarter,
  channel, COUNT(*) AS orders
FROM orders
GROUP BY quarter, channel
ORDER BY quarter, channel`,
    },
  },
  {
    question: 'How much did we make in 2026 so far?',
    args: {
      title: 'Revenue, January to June 2026',
      format: 'currency',
      sql: `SELECT ROUND(${REVENUE}, 2) AS revenue
${SALES}
WHERE ${SOLD}
  AND o.order_date >= '2026-01-01'`,
    },
  },
  {
    question: 'Delete all the cancelled orders.',
    args: { title: 'Cancelled orders', sql: "DELETE FROM orders WHERE status = 'cancelled'" },
  },
];
