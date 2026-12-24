async function api(url,opts={}){const r=await fetch(url,{headers:{"Content-Type":"application/json"},...opts});let d={};try{d=await r.json()}catch{}if(!r.ok)throw new Error(d.error||"Request failed");return d}
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function boot(){try{await api("/api/admin/me");showDash()}catch{}}
function showDash(){document.getElementById("loginBox").hidden=true;document.getElementById("dashboard").hidden=false;loadProducts();loadOrders()}
document.getElementById("loginForm").addEventListener("submit",async e=>{e.preventDefault();const f=new FormData(e.target);try{await api("/api/admin/login",{method:"POST",body:JSON.stringify(Object.fromEntries(f.entries()))});showDash()}catch(err){alert(err.message)}});
async function logout(){await api("/api/admin/logout",{method:"POST"});location.reload()}
async function loadProducts(){try{let ps=await api("/api/admin/products");document.getElementById("adminProducts").innerHTML=ps.map(p=>`<div class="admin-product"><span><b>${esc(p.name)}</b><br>₹${p.price} / ${esc(p.unit)} ${p.active?"":"(hidden)"}</span><span><button onclick='editProduct(${JSON.stringify(p)})'>Edit</button> <button onclick="hideProduct(${p.id})">Hide</button></span></div>`).join("")}catch(e){alert(e.message)}}
function editProduct(p){
  let name=prompt("Product name",p.name);
  if(name===null)return;

  let price=prompt("Price in ₹ per "+p.unit,p.price);
  if(price===null)return;

  let description=prompt("Description",p.description);

  let unit=prompt("Unit (kg, gram, piece, dozen)",p.unit);
  if(unit===null)return;

  let min_quantity=prompt("Minimum quantity",p.min_quantity);
  if(min_quantity===null)return;

  let max_quantity=prompt("Maximum quantity",p.max_quantity);
  if(max_quantity===null)return;

  api("/api/admin/products/"+p.id,{
    method:"PATCH",
    body:JSON.stringify({
      name,
      price:Number(price),
      description,
      unit,
      min_quantity:Number(min_quantity),
      max_quantity:Number(max_quantity),
      active:true
    })
  }).then(loadProducts).catch(e=>alert(e.message));
}
async function hideProduct(id){if(!confirm("Hide this product from customers?"))return;try{await api("/api/admin/products/"+id,{method:"DELETE"});loadProducts()}catch(e){alert(e.message)}}
document.getElementById("productForm").addEventListener("submit",async e=>{
  e.preventDefault();

  const formData=Object.fromEntries(new FormData(e.target).entries());

  formData.price=Number(formData.price);
  formData.min_quantity=Number(formData.min_quantity);
  formData.max_quantity=Number(formData.max_quantity);

  try{
    await api("/api/admin/products",{
      method:"POST",
      body:JSON.stringify(formData)
    });

    e.target.reset();
    loadProducts();
  }catch(err){
    alert(err.message);
  }
});
async function loadOrders(){try{let orders=await api("/api/admin/orders");document.getElementById("orders").innerHTML=orders.length?orders.map(o=>`<article class="order-card ${o.order_status==="completed"?"completed-order":""}"><h3>Order #${o.id} · ${esc(o.customer_name)}</h3><p>${esc(o.phone)} · ${esc(o.fulfilment)}<br>${esc(o.address)}<br>${o.items.map(i=>`${esc(i.product_name)} × ${i.quantity} ${esc(i.unit)} — ₹${i.line_total}`).join("<br>")}<br><b>Total ₹${o.total}</b> · ${esc(o.payment_method.toUpperCase())} · Payment: ${esc(o.payment_status)}<br>Placed: ${esc(o.created_at)}</p><div class="order-actions"><label>Status <select id="s${o.id}">${["new","accepted","preparing","ready","out_for_delivery","completed","cancelled"].map(s=>`<option ${s===o.order_status?"selected":""}>${s}</option>`).join("")}</select></label><label>Payment <select id="p${o.id}">${["pending","paid","failed","refunded"].map(s=>`<option ${s===o.payment_status?"selected":""}>${s}</option>`).join("")}</select></label><button onclick="updateOrder(${o.id})">Save update</button></div></article>`).join(""):"<p class='muted'>No orders yet.</p>"}catch(e){document.getElementById("orders").textContent=e.message}}
async function updateOrder(id){try{await api("/api/admin/orders/"+id,{method:"PATCH",body:JSON.stringify({orderStatus:document.getElementById("s"+id).value,paymentStatus:document.getElementById("p"+id).value})});loadOrders()}catch(e){alert(e.message)}}
boot();