SELECT c.name, a.total, b.orders
FROM customers AS c
JOIN (SELECT customer_id, SUM(total) AS total
      FROM orders
      GROUP BY customer_id) AS a ON a.customer_id = c.id
JOIN (SELECT customer_id, COUNT(*) AS orders
      FROM orders
      GROUP BY customer_id) AS b ON b.customer_id = c.id
WHERE c.active;
