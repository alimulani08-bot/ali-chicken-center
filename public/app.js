let products=[],cart=[],config={};
const money=n=>"₹"+Number(n).toLocaleString("en-IN",{maximumFractionDigits:2});
async function api(url,opts={}){const r=await fetch(url,{headers:{"Content-Type":"application/json",...(opts.headers||{})},...opts});let data={};try{data=await r.json()}catch{}if(!r.ok)throw new Error(data.error||"Something went wrong");return data}
async function init(){try{[products,config]=await Promise.all([api("/api/products"),api("/api/config")]);renderProducts();document.getElementById("address").textContent=config.address||"Shop address will be added soon.";document.getElementById("phone").textContent=config.phone?"Call: "+config.phone:"Shop phone number will be added soon.";document.getElementById("feeHint").textContent=`Delivery fee: ${money(config.deliveryFee)} · Pickup: no delivery fee.`;document.getElementById("year").textContent=new Date().getFullYear()}catch(e){document.getElementById("productGrid").textContent=e.message}}
function renderProducts(){document.getElementById("productGrid").innerHTML=products.map(p=>`<article class="product"><h3>${esc(p.name)}</h3><p>${esc(p.description||"Fresh chicken product.")}</p><div class="product-foot"><span class="price">${money(p.price)} / ${esc(p.unit)}</span><button class="btn" onclick="add(${p.id})">Add</button></div></article>`).join("")}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function add(id){
  const p=products.find(x=>x.id===id);
  if(!p)return;

  const row=cart.find(x=>x.productId===id);
  const step=quantityStep(p);

  if(row){
    const next=Number((row.quantity+step).toFixed(3));

    if(next>p.max_quantity)
      return alert("Maximum allowed: "+p.max_quantity+" "+p.unit);

    row.quantity=next;
  }else{
    const initial=Number(p.min_quantity);

    if(initial<=0 || initial>p.max_quantity)
      return alert("Product quantity range is invalid.");

    cart.push({productId:id,quantity:initial});
  }

  renderCart();
  openCart();
}
function removeItem(id){cart=cart.filter(x=>x.productId!==id);renderCart()}
function quantityStep(p){
  if(p.unit==="kg") return 0.5;
  if(p.unit==="gram") return 50;
  return 1;
}

function renderCart(){
  document.getElementById("count").textContent =
    cart.reduce((n,x)=>n+x.quantity,0);

  document.getElementById("cartItems").innerHTML = cart.length
    ? cart.map(x=>{
        let p=products.find(p=>p.id===x.productId);
        return `<div class="cart-row">
          <span><b>${esc(p.name)}</b><br>
          ${x.quantity} ${esc(p.unit)} · ${money(x.quantity*p.price)}</span>
          <span>
            <button onclick="changeQty(${p.id},-${quantityStep(p)})">−</button>
            <button onclick="changeQty(${p.id},${quantityStep(p)})">+</button>
            <button onclick="removeItem(${p.id})">Remove</button>
          </span>
        </div>`;
      }).join("")
    : "<p>Your cart is empty.</p>";

  let sub=cart.reduce((n,x)=>
    n+x.quantity*products.find(p=>p.id===x.productId).price,0);

  document.getElementById("cartTotal").textContent=money(sub);
}
function changeQty(id,d){
  const x=cart.find(x=>x.productId===id);
  const p=products.find(p=>p.id===id);
  if(!x||!p)return;

  const next=Math.round((x.quantity+d)*100)/100;

  if(next<p.min_quantity){
    return alert("Minimum allowed quantity: "+p.min_quantity+" "+p.unit);
  }

  if(next>p.max_quantity){
    return alert("Maximum allowed quantity: "+p.max_quantity+" "+p.unit);
  }

  x.quantity=next;
  renderCart();
}
function openCart(){document.getElementById("shade").classList.add("show")}function closeCart(){document.getElementById("shade").classList.remove("show")}
function checkout(){if(!cart.length)return alert("Add products first.");closeCart();document.getElementById("checkoutShade").classList.add("show");document.getElementById("orderResult").innerHTML=""}
function closeCheckout(){document.getElementById("checkoutShade").classList.remove("show")}
document.querySelector('select[name="fulfilment"]').addEventListener("change",e=>{document.getElementById("addressField").style.display=e.target.value==="delivery"?"block":"none"});
document.getElementById("orderForm").addEventListener("submit",async e=>{e.preventDefault();const f=new FormData(e.target),body=Object.fromEntries(f.entries());body.items=cart;const button=e.target.querySelector("button[type=submit]");button.disabled=true;try{const result=await api("/api/orders",{method:"POST",body:JSON.stringify(body)});cart=[];renderCart();let html=`<div class="admin-card"><h3>Order #${result.orderId} received</h3><p>Total: <b>${money(result.total)}</b></p><p>${esc(result.message)}</p>`;if(result.upiLink)html+=`<a class="btn full" href="${result.upiLink}">Pay with UPI</a><p class="hint">After paying, contact the shop and share your UPI transaction reference. Payment is not automatically verified.</p>`;html+="</div>";document.getElementById("orderResult").innerHTML=html;e.target.reset();}catch(err){alert(err.message)}finally{button.disabled=false}});
init();