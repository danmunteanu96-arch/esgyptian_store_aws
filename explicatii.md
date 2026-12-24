# Apăs „Pay”. Ce se întâmplă până văd comanda?

Ai pus **2 bucăți × 25 USD** în coș și ai un cupon de **20%**. Vrei să vezi **40 USD** pe pagina comenzii. Urmărește aceeași comandă, numită `A` mai jos (în aplicație, `A` este un UUID).

```text
CE FAC EU ÎN FRONT                  CE SE ÎNTÂMPLĂ ÎN SPATE
① Adaug 2 bucăți în coș ─────────► Basket cere prețul de la Products și salvează coșul: 50 USD.
② Apăs Pay ──────────────────────► Basket citește coșul, verifică cuponul și fixează comanda A: 40 USD.
                                   Basket publică A în EventBridge. Din acest moment există două trasee:
                                   ├─ către browser: Basket consumă coșul → răspunde 202 cu orderId=A.
                                   └─ în fundal: EventBridge → SQS → Orders worker → scrie A în Orders.
③ Frontul deschide pagina lui A ──► GET /orders/A → Orders API citește comanda mea → afișez 40 USD.
                                   Dacă scrierea din fundal nu s-a terminat: 404 temporar → repet GET, nu Pay.
```

**Ce există și ce este exemplu de front:** backendul implementează salvarea coșului, checkout-ul și citirea comenzii. Nu încasează bani de pe card și nu trimite un redirect HTTP. Butonul „Pay”, navigarea și reîncercarea citirii sunt acțiuni pe care le-ar implementa frontul. Lambda nu se creează la click; la deploy se creează funcția, iar la click AWS o **invocă**. Ce se creează la primul pas este **rândul coșului**.

## ① Adaug în coș. Cine află prețul și cine scrie coșul?

```mermaid
sequenceDiagram
    actor F as Eu / Front
    participant G as API Gateway
    participant B as Basket Lambda
    participant P as Products Lambda
    participant DP as Tabela Products
    participant DB as Tabela Basket
    F->>G: PUT /basket · ID produs X, cantitate 2
    G->>B: BasketController.save → BasketService.save
    B->>G: ProductPricesClient.read · POST /product/prices cu toate ID-urile
    G->>P: ProductsController.prices → ProductsService.prices
    P->>DP: ProductsRepository.readPrices · BatchGetItem
    DP-->>P: X, 2500 cenți, USD
    P-->>G: 200 cu lista de prețuri
    G-->>B: Prețul oficial este 2500 cenți
    B->>B: priceBasket · 2 × 2500 = 5000 cenți
    B->>DB: BasketRepository.save · PutItem sub cheia ownerId, revizie nouă
    B-->>F: Prin gateway: 200, coșul meu valorează 50 USD
```

**Fișierele de urmărit**, pornind din `api/src/`:

- [basket/basket.controller.ts](api/src/basket/basket.controller.ts) → [basket/basket.service.ts](api/src/basket/basket.service.ts): `save()` primește produsele, cere prețurile, calculează și salvează.
- [basket/product-prices.client.ts](api/src/basket/product-prices.client.ts): `read()` trimite un singur POST semnat către **aceeași Lambda Products** pentru întregul coș. Products repetă doar citirea cheilor neprocesate de DynamoDB, nu întregul apel HTTP. Nu există Lambda separată pentru prețuri.
- [products/lambda.ts](api/src/products/lambda.ts) este intrarea Node; [products.controller.ts](api/src/products/products.controller.ts) → [products.service.ts](api/src/products/products.service.ts) → [products.repository.ts](api/src/products/products.repository.ts) gestionează acel `POST`.
- [basket/price-basket.ts](api/src/basket/price-basket.ts) calculează totalul; [basket/basket.repository.ts](api/src/basket/basket.repository.ts) îl persistă. În acest moment **nu există încă o comandă**.

## ② Apăs Pay. Ce așteaptă browserul înainte să poată schimba pagina?

```mermaid
sequenceDiagram
    actor F as Eu / Front
    participant G as API Gateway
    participant B as Basket Lambda
    participant DB as Tabela Basket
    participant C as Coupons evaluator
    participant DC as Tabela Coupons
    participant E as EventBridge
    F->>G: POST /basket/checkout · couponCode
    G->>B: BasketController.checkout → BasketService.checkout(ownerId, input)
    B->>DB: BasketRepository.read(ownerId) · citește coșul meu
    DB-->>B: Coș cu 5000 cenți, fără checkout anterior
    B->>B: startCheckout · nu mai cere prețul de la Products
    opt Am introdus un cupon
        B->>C: CouponLookup.percentage · invocare privată cu subtotalul și moneda
        C->>DC: CouponRepository.get(cod)
        DC-->>C: Cupon de 20%, prag 5000 cenți USD
        C-->>B: evaluateCoupon · eligibil, 20%
    end
    B->>B: Creează ID-ul A. 5000 minus 1000 = 4000 cenți
    B->>DB: recordPendingCheckout · adaugă A și suma în ACELAȘI rând
    B->>E: CheckoutPublisher.publish · eveniment place_order pentru A
    E-->>B: Eveniment acceptat, eventId primit
    B->>DB: consume · șterge numai dacă rândul încă aparține checkout-ului A
    B-->>F: Prin gateway: 202 cu orderId=A și eventId
    F->>F: Frontul folosește orderId pentru a deschide pagina comenzii A
```

**Unde pun breakpoint la Pay?** În [`BasketService.checkout()`](api/src/basket/basket.service.ts). De acolo vezi `startCheckout()` pentru un coș nou sau `resumeCheckout()` la reîncercare. Pentru cupon, urmărești [`CouponLookup.percentage()`](api/src/basket/coupon-lookup.ts) → [`CouponEvaluationController.evaluate()`](api/src/coupons/coupon-evaluation.controller.ts) → [`CouponsService.evaluate()`](api/src/coupons/coupons.service.ts) → [`CouponRepository.get()`](api/src/coupons/coupon.repository.ts) și [`evaluateCoupon()`](api/src/coupons/coupon-eligibility.ts). **Coupons răspunde cu procentul; Basket calculează suma.** Fără cupon, se sare peste întregul apel și suma rămâne 50 USD. Cu un cupon neeligibil, Basket răspunde `422` înainte de publicare: nu există `orderId` către care să navighezi.

**De ce salvează `A` înainte să publice?** Dacă EventBridge acceptă mesajul, dar Basket se oprește înainte să șteargă coșul, reîncercarea găsește `A` și retrimite **tot A la 40 USD**. Nu creează comanda `B`. Condițiile pentru scriere și ștergere sunt în [`BasketRepository.recordPendingCheckout()` și `consume()`](api/src/basket/basket.repository.ts); verificarea acceptării mesajului este în [`CheckoutPublisher.publish()`](api/src/basket/checkout.publisher.ts).

## ③ Sunt pe pagina comenzii. Cine scrie `A` și cine răspunde la GET?

Sunt **două Lambda diferite**: workerul scrie, API-ul citește. După acceptarea evenimentului, scrierea și navigarea browserului pot avansa independent. Mai jos este exemplul în care browserul ajunge primul.

```mermaid
sequenceDiagram
    actor F as Front / pagina comenzii A
    participant G as API Gateway
    participant R as Orders API Lambda
    participant D as Tabela Orders
    participant E as EventBridge
    participant Q as SQS
    participant W as Orders worker Lambda
    E->>Q: Regula place_order livrează mesajul A
    F->>G: GET /orders/A · cerere semnată de utilizator
    G->>R: OrdersController.get → OrdersService.get
    R->>D: OrderRepository.get · GetItem(ownerId, A)
    D-->>R: Încă nu există rândul
    R-->>F: Prin gateway: 404
    Q->>W: Lambda preia mesajul prin maparea SQS → worker
    W->>W: OrderEventsController.receive → OrdersService.record
    W->>D: OrderRepository.create · PutItem numai dacă A nu există deja
    F->>G: Reîncerc doar GET /orders/A
    G->>R: OrdersController.get → OrdersService.get
    R->>D: OrderRepository.get · aceeași cheie (ownerId, A)
    D-->>R: A, USD, subtotal 5000, reducere 1000, total 4000
    R-->>F: Prin gateway: 200 cu comanda; afișez 40 USD
```

Dacă workerul a terminat deja, **primul GET întoarce direct `200`**. Frontul ar trebui să reîncerce limitat doar după un checkout acceptat, nu să trateze orice `404` ca temporar. O comandă inexistentă sau a altui utilizator rămâne `404`.

| Ce caut? | Fișierul și funcția |
|---|---|
| Cine trimite evenimentul în coadă? | [`routeCheckoutToOrders()`](infra/lib/eventbridge/basket-events.ts) definește regula EventBridge și ținta SQS. |
| Unde este desemnat consumatorul? | [`infra-stack.ts`](infra/lib/infra-stack.ts): `orders.worker.addEventSource(new SqsEventSource(queue, { batchSize: 1 }))`. Linia configurează legătura la deploy; la runtime AWS preia mesajele. |
| Cine scrie efectiv comanda? | [`OrderEventsController.receive()`](api/src/orders/order-events.controller.ts) citește mesajul → [`OrdersService.record()`](api/src/orders/orders.service.ts) verifică totalurile → [`OrderRepository.create()`](api/src/orders/order.repository.ts) scrie rândul. Un duplicat pentru `A` nu suprascrie comanda. Livrările eșuate și mesajele care nu pot fi procesate după reîncercări ajung în DLQ, nu într-o comandă fictivă. |
| Cine îmi returnează comanda? | [`OrdersController.get()`](api/src/orders/orders.controller.ts) ia identitatea autentificată prin [`@IamOwner()`](api/src/http/decorators/iam-owner.decorator.ts) → [`OrdersService.get()`](api/src/orders/orders.service.ts) → [`OrderRepository.get()`](api/src/orders/order.repository.ts). Citește doar Orders; nu mai apelează Basket, Products sau Coupons. |

**De reținut:** `202` = „am acceptat checkout-ul A”. `200` la `GET /orders/A` = „comanda A este salvată și o poți afișa”. Niciunul nu înseamnă „card debitat”.
