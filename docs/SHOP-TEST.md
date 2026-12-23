# A day in the shop: 20 tasks to try

Do them in order: each one uses what the one before it left behind. The numbers are what you should see at the end of each task.

## Start the app
You need Docker and about 4 GB of free memory. From the project folder:

1. Copy `server/.env.example` to `server/.env`. Set the three database passwords (at least 8 characters, with capitals, small letters, digits and a symbol), and fill `JWT_SECRET` and `ENCRYPTION_KEY` with two different results of `openssl rand -base64 32`. Set `PUBLIC_URL` and `CORS_ORIGINS` to `http://localhost:4000`.
2. `docker compose --env-file server/.env --profile app up -d --build`
3. `docker compose --env-file server/.env --profile app exec -e SEED_DEMO=true -e SEED_DAYS=20 api node dist/cli.js seed`
4. Open http://localhost:4000

| Who | Email | Password |
|---|---|---|
| Owner (Maya, approval PIN 2468) | owner@demo.test | Demo-pass-2026 |
| Cashier (Tania) | cashier@demo.test | Demo-pass-2026 |

These logins are published here, so never load the demo data on a server other people can reach. Sign in as the cashier in one browser and as the owner in another (or a private window). The till is in the Gulshan store.

## The tasks

| # | Who | Do this | You should see |
|---|---|---|---|
| 1 | Cashier | Team > Attendance > Clock in | The button changes to Clock out |
| 2 | Cashier | Point of sale > enter 5000 as cash in the drawer > Open the till | The selling screen |
| 3 | Owner | Catalog > Products > New product. Silk Scarf, any barcode, category Apparel, Bangladesh price 1000 | The product page |
| 4 | Owner | Purchasing > Purchase orders > new order. Supplier Tangail Weavers Co-op, 50 scarves at 400 > Save and submit > Approve if asked > Mark as sent | Stock is still 0 |
| 5 | Owner | On that order: Receive goods > 50 > Confirm receipt | Stock is 50 |
| 6 | Owner | On the receipt: Enter invoice > Save > Approve > pay it | The bill of ৳20,000 is paid |
| 7 | Cashier | Scan (or type) the barcode twice > F9 > cash 2500 > Enter > P prints | Total ৳2,000, change ৳500, stock 48 |
| 8 | Cashier | Scan once > F6 > discount 25% > F9 > choose Maya, PIN 1111, then 2468 | The wrong PIN is refused, the right one sells at ৳750 |
| 9 | Cashier | Scan once > F9 > bKash 600 with any reference > Add payment > Cash > Complete sale | Two payments on one invoice |
| 10 | Cashier | Scan once > F8 > name it > Enter. Then F8 > Resume, and sell for cash | The cart comes back, stock 45 |
| 11 | Owner | At the till: scan > F4 > type a new phone number > Add a new customer. Try to put the sale on their account. Then set a credit limit of 5000 on the customer's page. Back at the till the cart is still there: scan one more, and put it on their account | Refused without a limit; then the customer owes ৳2,000 |
| 12 | Owner | Finance > Balances > the customer > Record payment > 2000 | The balance is 0 |
| 13 | Owner | Sales > the invoice from task 7 > Return items > 1 scarf | ৳1,000 refunded in cash, stock 44 |
| 14 | Owner | At the till: scan > pick the customer > Save as order > Delivery. On the order: Take a payment (bKash) > Mark as shipped > Complete order | The order is complete, stock 43 |
| 15 | Owner | Stock > Adjustments > new > Mark as damaged > 1 scarf | 42 left to sell |
| 16 | Owner | Settings > Companies and stores: add a warehouse to Gulshan. Stock > Transfers: move 10 scarves to it > Approve > Send goods > Receive goods | Stock leaves the shop when sent, and arrives only when received: 32 and 10 |
| 17 | Owner | Stock > Counts > Start a count of the new warehouse > enter 9 > Finish > Approve | Stock corrected from 10 to 9 |
| 18 | Owner | Finance > Expenses > New expense > 2400 > Approve > pay it | The expense is paid |
| 19 | Cashier | Till T1 > Close > enter 5000, then 8140 | 5000 is refused as too far off; 8140 closes ৳10 short |
| 20 | Owner | Finance > Statements > Trial balance, then Stock > Stock check | Debits equal credits, and stock agrees with the books |

Task 19 expects ৳8,150: the 5,000 float, plus 2,000, 750, 400 and 1,000 in cash sales, less the 1,000 refund.

## Run all 20 automatically
With Playwright installed: `node e2e/shop-day.cjs`. It does the same steps in a real browser, then reads each result back from the server. Set `BASE` for another address and `SHOTS` for a folder of screenshots.

## Not covered here
bKash, Nagad, SSLCommerz and Fonepay are typed in by reference; no money moves. A real barcode scanner, receipt printer and cash drawer have not been tried. The 20 tasks run in the Bangladesh store only.
