# WooCommerce

The steps an owner follows, and what this connection can't see, are in [connector.ts](connector.ts), because the screen shows them.

**Status: beta.** It passes the shared tests with sample messages, and has not been verified with a live shop.

## Where the facts come from

Read on 24 December 2026: [webhooks](https://developer.woocommerce.com/docs/apis/rest-api/v3/webhooks/), [orders](https://developer.woocommerce.com/docs/apis/rest-api/v3/orders/), [authentication](https://developer.woocommerce.com/docs/apis/rest-api/authentication/) and WooCommerce's own [webhook code](https://github.com/woocommerce/woocommerce/blob/trunk/plugins/woocommerce/includes/class-wc-webhook.php).

| Choice | Why |
|---|---|
| Its first message is answered without a signature, and not kept | WooCommerce tries a new address with an unsigned `webhook_id=…`, and shows the owner an error unless we answer |
| The newest `date_modified_gmt` counts | Messages can come out of order, and carry no number to sort them by |
| `pending` and `failed` are not orders yet | The customer has not finished the checkout |
| A status we don't know counts as placed | Shops add their own, such as "packed" |
| A line's price is what it comes to, with discount and tax, divided by its quantity | The total must match to the kobo. When it doesn't divide evenly, the line is kept whole |
| "Paid" in the shop proves nothing | Only the payment company or the bank can say that |
| The payment number is kept | It points to the payment that the shop means |

## Looking orders up

The key needs the permission **Read**. We ask for orders changed since we last asked, less three days, and keep what an order needs: no address, no email.

## Verify it with a shop

1. Save the webhook. WooCommerce must show no error.
2. Place an order with a discount and delivery. The total here must be the same, to the kobo.
3. Change its quantity in WooCommerce, then cancel it. The order here must follow.
4. Add the read-only key, pause the webhook, and place another. It must come within the hour.
