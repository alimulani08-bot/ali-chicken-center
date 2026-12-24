require("dotenv").config();
const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const path = require("path");

const app = express();
app.set("trust proxy", 1);
const PORT = Number(process.env.PORT || 3000);
const db = new Database(path.join(__dirname, "shop.sqlite"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  price REAL NOT NULL CHECK(price >= 0),
  unit TEXT NOT NULL DEFAULT 'kg',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT DEFAULT '',
  fulfilment TEXT NOT NULL CHECK(fulfilment IN ('delivery','pickup')),
  payment_method TEXT NOT NULL CHECK(payment_method IN ('upi','cod')),
  payment_status TEXT NOT NULL DEFAULT 'pending',
  order_status TEXT NOT NULL DEFAULT 'new',
  subtotal REAL NOT NULL,
  delivery_fee REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL,
  payment_reference TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER,
  product_name TEXT NOT NULL,
  quantity REAL NOT NULL,
  unit TEXT NOT NULL,
  unit_price REAL NOT NULL,
  line_total REAL NOT NULL
);
`);
// Add quantity range fields to existing products table
const productColumns = db.prepare("PRAGMA table_info(products)").all();

if (!productColumns.some(c => c.name === "min_quantity")) {
  db.exec("ALTER TABLE products ADD COLUMN min_quantity REAL NOT NULL DEFAULT 0.5");
}

if (!productColumns.some(c => c.name === "max_quantity")) {
  db.exec("ALTER TABLE products ADD COLUMN max_quantity REAL NOT NULL DEFAULT 10");
}
const adminUser = process.env.ADMIN_USERNAME || "admin";
const adminPass = process.env.ADMIN_PASSWORD || "change-this-before-launch";
if (!db.prepare("SELECT id FROM admins WHERE username=?").get(adminUser)) {
  const hash = bcrypt.hashSync(adminPass, 12);
  db.prepare("INSERT INTO admins(username,password_hash) VALUES(?,?)").run(adminUser, hash);
}
if (db.prepare("SELECT COUNT(*) AS n FROM products").get().n === 0) {
  const seed = db.prepare("INSERT INTO products(name,description,price,unit) VALUES(?,?,?,?)");
  [
    ["Whole Chicken", "Cleaned and prepared on request", 220, "kg"],
    ["Chicken Curry Cut", "Cut for everyday home cooking", 240, "kg"],
    ["Boneless Chicken", "Boneless portions, subject to availability", 360, "kg"],
    ["Chicken Wings", "Fresh wings, subject to availability", 260, "kg"],
    ["Chicken Liver", "Fresh liver, subject to availability", 180, "kg"]
  ].forEach(p => seed.run(...p));
}

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "30kb" }));
app.use(express.urlencoded({ extended: false }));
app.use(session({
  name: "acc.sid",
  secret: process.env.SESSION_SECRET || "development-only-change-this-secret",
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 8 * 60 * 60 * 1000 }
}));
app.use("/api/admin/login", rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false }));
app.use(express.static(path.join(__dirname, "public")));

const shop = {
  name: process.env.SHOP_NAME || "Ali Chicken Centre",
  phone: process.env.SHOP_PHONE || "",
  address: process.env.SHOP_ADDRESS || "",
  upiId: process.env.UPI_ID || "",
  upiPayeeName: process.env.UPI_PAYEE_NAME || "Ali Chicken Centre",
  deliveryFee: Number(process.env.DELIVERY_FEE || 20),
  minOrder: Number(process.env.MIN_ORDER || 0)
};
const safeProduct = p => ({
  id: p.id,
  name: p.name,
  description: p.description,
  price: p.price,
  unit: p.unit,
  min_quantity: p.min_quantity,
  max_quantity: p.max_quantity
});
function adminOnly(req,res,next){ if(req.session.adminId) return next(); return res.status(401).json({error:"Admin login required"}); }
function cleanText(v,max=160){ return String(v ?? "").trim().slice(0,max); }
function validPhone(v){ return /^[0-9+\-\s]{8,16}$/.test(v); }

app.get("/api/config", (req,res)=>res.json({
  shopName:shop.name, phone:shop.phone, address:shop.address, upiId:shop.upiId,
  upiPayeeName:shop.upiPayeeName, deliveryFee:shop.deliveryFee, minOrder:shop.minOrder
}));
app.get("/api/products", (req,res)=>{
  const rows=db.prepare("SELECT * FROM products WHERE active=1 ORDER BY id").all();
  res.json(rows.map(safeProduct));
});

app.post("/api/orders", (req,res)=>{
  const body=req.body || {};
  const customer=cleanText(body.customerName,100), phone=cleanText(body.phone,20);
  const address=cleanText(body.address,300), fulfilment=body.fulfilment, payment=body.paymentMethod;
  const items=Array.isArray(body.items)?body.items:[];
  if(!customer || !validPhone(phone)) return res.status(400).json({error:"Enter your name and a valid phone number."});
  if(!["delivery","pickup"].includes(fulfilment)) return res.status(400).json({error:"Choose delivery or pickup."});
  if(fulfilment==="delivery" && address.length<8) return res.status(400).json({error:"Enter your complete delivery address."});
  if(!["upi","cod"].includes(payment)) return res.status(400).json({error:"Choose UPI or Cash on Delivery."});
  if(!items.length || items.length>30) return res.status(400).json({error:"Your cart is empty or too large."});

  const getProduct=db.prepare("SELECT * FROM products WHERE id=? AND active=1");
  let subtotal=0, resolved=[];
  for(const item of items){
    const product=getProduct.get(Number(item.productId));
    const quantity=Number(item.quantity);
    if(
  !product ||
  !Number.isFinite(quantity) ||
  quantity < product.min_quantity ||
  quantity > product.max_quantity
) {
  return res.status(400).json({
    error: product
      ? `${product.name}: allowed quantity is ${product.min_quantity} to ${product.max_quantity} ${product.unit}.`
      : "A product is invalid. Please refresh your cart."
  });
}
    const line=Math.round(product.price*quantity*100)/100;
    subtotal+=line;
    resolved.push({product,quantity,line});
  }
  subtotal=Math.round(subtotal*100)/100;
  if(subtotal<shop.minOrder) return res.status(400).json({error:`Minimum order is ₹${shop.minOrder}.`});
  const deliveryFee=fulfilment==="delivery"?shop.deliveryFee:0;
  const total=Math.round((subtotal+deliveryFee)*100)/100;
  const create=db.transaction(()=>{
    const info=db.prepare(`INSERT INTO orders(customer_name,phone,address,fulfilment,payment_method,subtotal,delivery_fee,total)
      VALUES(?,?,?,?,?,?,?,?)`).run(customer,phone,address,fulfilment,payment,subtotal,deliveryFee,total);
    const insert=db.prepare(`INSERT INTO order_items(order_id,product_id,product_name,quantity,unit,unit_price,line_total)
      VALUES(?,?,?,?,?,?,?)`);
    resolved.forEach(x=>insert.run(info.lastInsertRowid,x.product.id,x.product.name,x.quantity,x.product.unit,x.product.price,x.line));
    return Number(info.lastInsertRowid);
  });
  const orderId=create();
  const upiLink=`upi://pay?pa=${encodeURIComponent(shop.upiId)}&pn=${encodeURIComponent(shop.upiPayeeName)}&am=${total.toFixed(2)}&cu=INR&tn=${encodeURIComponent("Ali Chicken Centre order "+orderId)}`;
  res.status(201).json({orderId,total,deliveryFee,paymentMethod:payment,paymentStatus:"pending",
    upiLink:payment==="upi" && shop.upiId?upiLink:null,
    message:payment==="upi"?"Order received. Complete UPI payment and share the transaction reference with the shop. Your payment remains unverified until the shop confirms it.":"Order received. Pay cash at delivery or pickup."});
});

app.post("/api/admin/login", (req,res)=>{
  const username=cleanText(req.body?.username,80), password=String(req.body?.password||"");
  const admin=db.prepare("SELECT * FROM admins WHERE username=?").get(username);
  if(!admin || !bcrypt.compareSync(password,admin.password_hash)) return res.status(401).json({error:"Incorrect username or password."});
  req.session.regenerate(err=>{
    if(err) return res.status(500).json({error:"Could not start session."});
    req.session.adminId=admin.id;
    res.json({ok:true,username:admin.username});
  });
});
app.post("/api/admin/logout",adminOnly,(req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get("/api/admin/me",adminOnly,(req,res)=>res.json({ok:true}));
app.get("/api/admin/orders",adminOnly,(req,res)=>{
  const orders=db.prepare("SELECT * FROM orders ORDER BY id DESC LIMIT 300").all();
  const items=db.prepare("SELECT * FROM order_items WHERE order_id=?");
  res.json(orders.map(o=>({...o,items:items.all(o.id)})));
});
app.patch("/api/admin/orders/:id",adminOnly,(req,res)=>{
  const id=Number(req.params.id), status=req.body?.orderStatus, payment=req.body?.paymentStatus;
  const allowedStatus=["new","accepted","preparing","ready","out_for_delivery","completed","cancelled"];
  const allowedPayment=["pending","paid","failed","refunded"];
  if(!Number.isInteger(id) || (status && !allowedStatus.includes(status)) || (payment && !allowedPayment.includes(payment)))
    return res.status(400).json({error:"Invalid update."});
  const order=db.prepare("SELECT id FROM orders WHERE id=?").get(id);
  if(!order) return res.status(404).json({error:"Order not found."});
  if(status) db.prepare("UPDATE orders SET order_status=? WHERE id=?").run(status,id);
  if(payment) db.prepare("UPDATE orders SET payment_status=? WHERE id=?").run(payment,id);
  res.json({ok:true});
});
app.post("/api/admin/products",adminOnly,(req,res)=>{
  const name=cleanText(req.body?.name,100);
  const description=cleanText(req.body?.description,300);
  const price=Number(req.body?.price);
  const unit=cleanText(req.body?.unit,12)||"kg";
  const minQuantity=Number(req.body?.min_quantity);
  const maxQuantity=Number(req.body?.max_quantity);
  const allowedUnits=["kg","gram","piece","dozen"];

  if(!name || !Number.isFinite(price) || price<0 || price>100000)
    return res.status(400).json({error:"Enter a valid product name and price."});

  if(!allowedUnits.includes(unit))
    return res.status(400).json({error:"Invalid unit."});

  if(!Number.isFinite(minQuantity) || !Number.isFinite(maxQuantity) ||
     minQuantity<=0 || maxQuantity<minQuantity)
    return res.status(400).json({error:"Enter a valid minimum and maximum quantity."});

  const info=db.prepare(`
    INSERT INTO products(name,description,price,unit,min_quantity,max_quantity)
    VALUES(?,?,?,?,?,?)
  `).run(name,description,price,unit,minQuantity,maxQuantity);

  res.status(201).json(
    safeProduct(db.prepare("SELECT * FROM products WHERE id=?").get(info.lastInsertRowid))
  );
});
  const name=cleanText(req.body?.name,100), description=cleanText(req.body?.description,300);
  const price=Number(req.body?.price), unit=cleanText(req.body?.unit,12)||"kg";
  if(!name || !Number.isFinite(price) || price<0 || price>100000) return res.status(400).json({error:"Enter a product name and valid price."});
  const info=db.prepare("INSERT INTO products(name,description,price,unit) VALUES(?,?,?,?)").run(name,description,price,unit);
  res.status(201).json(safeProduct(db.prepare("SELECT * FROM products WHERE id=?").get(info.lastInsertRowid)));
});
app.patch("/api/admin/products/:id",adminOnly,(req,res)=>{
  const id=Number(req.params.id);
  const name=cleanText(req.body?.name,100);
  const description=cleanText(req.body?.description,300);
  const price=Number(req.body?.price);
  const unit=cleanText(req.body?.unit,12)||"kg";
  const minQuantity=Number(req.body?.min_quantity);
  const maxQuantity=Number(req.body?.max_quantity);
  const active=req.body?.active===false?0:1;
  const allowedUnits=["kg","gram","piece","dozen"];

  if(!Number.isInteger(id)||!name||!Number.isFinite(price)||price<0)
    return res.status(400).json({error:"Invalid product details."});

  if(!allowedUnits.includes(unit))
    return res.status(400).json({error:"Invalid unit."});

  if(!Number.isFinite(minQuantity)||!Number.isFinite(maxQuantity)||
     minQuantity<=0||maxQuantity<minQuantity)
    return res.status(400).json({error:"Invalid quantity range."});

  const info=db.prepare(`
    UPDATE products
    SET name=?,description=?,price=?,unit=?,
        min_quantity=?,max_quantity=?,active=?
    WHERE id=?
  `).run(name,description,price,unit,minQuantity,maxQuantity,active,id);

  if(!info.changes)
    return res.status(404).json({error:"Product not found."});

  res.json({ok:true});
});
  const id=Number(req.params.id), name=cleanText(req.body?.name,100), description=cleanText(req.body?.description,300);
  const price=Number(req.body?.price), unit=cleanText(req.body?.unit,12)||"kg", active=req.body?.active===false?0:1;
  if(!Number.isInteger(id)||!name||!Number.isFinite(price)||price<0) return res.status(400).json({error:"Invalid product details."});
  const info=db.prepare("UPDATE products SET name=?,description=?,price=?,unit=?,active=? WHERE id=?").run(name,description,price,unit,active,id);
  if(!info.changes) return res.status(404).json({error:"Product not found."});
  res.json({ok:true});
});
app.delete("/api/admin/products/:id",adminOnly,(req,res)=>{
  const info=db.prepare("UPDATE products SET active=0 WHERE id=?").run(Number(req.params.id));
  if(!info.changes) return res.status(404).json({error:"Product not found."});
  res.json({ok:true});
});
app.get("/api/admin/products",adminOnly,(req,res)=>res.json(db.prepare("SELECT * FROM products ORDER BY id").all()));

app.get("/admin",(req,res)=>res.sendFile(path.join(__dirname,"public","admin.html")));
app.get("*",(req,res)=>res.sendFile(path.join(__dirname,"public","index.html")));
app.listen(PORT,()=>console.log(`Ali Chicken Centre running at http://localhost:${PORT}`));
