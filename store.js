(() => {
  const $ = id => document.getElementById(id);
  const products = (window.MAYB3LINE_PRODUCTS || []).filter(p=>p.id && p.name && Number.isSafeInteger(p.price) && p.price >= 0 && Array.isArray(p.variants));
  const byId = new Map(products.map(p=>[p.id,p]));
  const format = cents => new Intl.NumberFormat('en-AU',{style:'currency',currency:'AUD'}).format(cents/100)+' AUD';
  const create = (tag,text,cls) => {const el=document.createElement(tag);if(text!=null)el.textContent=text;if(cls)el.className=cls;return el;};
  let cart=[];
  try {const saved=JSON.parse(localStorage.getItem('mayb3line-store-cart')||'[]');if(Array.isArray(saved))cart=saved;}catch{}
  function normalize(){
    cart=cart.flatMap(row=>{const p=byId.get(row.id),v=p?.variants.find(v=>v.name===row.variant);const qty=Math.min(Math.max(0,Math.trunc(Number(row.qty)||0)),Math.max(0,Math.trunc(v?.stock||0)));return p&&v&&qty?[{id:p.id,variant:v.name,qty}]:[];});
  }
  function save(){normalize();try{localStorage.setItem('mayb3line-store-cart',JSON.stringify(cart));}catch{}}
  const subtotal=()=>cart.reduce((sum,row)=>sum+byId.get(row.id).price*row.qty,0);
  function add(p,variant){const v=p.variants.find(v=>v.name===variant);if(!v||v.stock<1)return;const row=cart.find(r=>r.id===p.id&&r.variant===variant);if(row){row.qty=Math.min(v.stock,row.qty+1);}else cart.push({id:p.id,variant,qty:1});save();renderCart();renderProducts();}
  function button(text,handler){const b=create('button',text);b.type='button';b.addEventListener('click',handler);return b;}
  function view(name){for(const key of ['shop','cart','checkout']){$('store'+key[0].toUpperCase()+key.slice(1)).hidden=key!==name;}document.querySelectorAll('.store-nav [data-store-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.storeView===name)));renderCart();}
  function renderProducts(){
    const q=$('storeSearch').value.toLowerCase().trim(),category=$('storeCategory').value,sort=$('storeSort').value;
    const list=products.filter(p=>(category==='all'||category===p.category)&&[p.name,p.description,p.category].join(' ').toLowerCase().includes(q));
    if(sort==='low')list.sort((a,b)=>a.price-b.price);if(sort==='high')list.sort((a,b)=>b.price-a.price);if(sort==='name')list.sort((a,b)=>a.name.localeCompare(b.name));
    $('storeProducts').replaceChildren();$('storeEmpty').hidden=list.length>0;$('storeEmpty').textContent=products.length?'no matching products.':'store is empty.';
    for(const p of list){
      const card=create('article',null,'store-product');
      if(p.image){const img=create('img');img.src=p.image;img.alt=p.name;img.loading='lazy';card.append(img);}
      card.append(create('h3',p.name),create('p',p.description||''),create('strong',format(p.price)));
      const variant=create('select');variant.setAttribute('aria-label','Size or option for '+p.name);
      for(const v of p.variants){const opt=create('option',v.name+(v.stock>0?'':' — sold out'));opt.value=v.name;opt.disabled=v.stock<1;variant.append(opt);}
      const addBtn=button('add to cart',()=>add(p,variant.value));
      const sync=()=>{const v=p.variants.find(v=>v.name===variant.value);const inCart=cart.find(r=>r.id===p.id&&r.variant===v?.name)?.qty||0;addBtn.disabled=!v||v.stock<=inCart;addBtn.textContent=addBtn.disabled?'unavailable':'add to cart';};
      variant.addEventListener('change',sync);sync();card.append(variant,addBtn);$('storeProducts').append(card);
    }
  }
  function renderCart(){
    normalize();const count=cart.reduce((sum,row)=>sum+row.qty,0);$('storeCount').textContent=count;$('storeBadge').textContent=count;$('storeBadge').hidden=!count;
    $('cartTotal').textContent=$('checkoutTotal').textContent=format(subtotal());
    $('cartItems').replaceChildren();$('checkoutItems').replaceChildren();
    if(!cart.length){$('cartItems').append(create('p','your cart is empty.','store-empty'));$('checkoutItems').append(create('p','your cart is empty.','store-empty'));}
    for(const row of cart){const p=byId.get(row.id),v=p.variants.find(v=>v.name===row.variant);const line=create('div',null,'cart-line');line.append(create('span',p.name+' / '+row.variant),create('span',format(p.price*row.qty)));
      const controls=create('div',null,'cart-controls');const update=n=>{row.qty=n;save();renderCart();renderProducts();};
      const minus=button('−',()=>update(row.qty-1)),plus=button('+',()=>update(row.qty+1));minus.setAttribute('aria-label','Decrease quantity');plus.setAttribute('aria-label','Increase quantity');plus.disabled=row.qty>=v.stock;controls.append(minus,create('span',String(row.qty)),plus,button('remove',()=>update(0)));line.append(controls);$('cartItems').append(line);
      $('checkoutItems').append(create('p',p.name+' / '+row.variant+' × '+row.qty+' — '+format(p.price*row.qty)));
    }
    $('storeCheckoutButton').disabled=!count;$('checkoutStatus').textContent=count?'Payments are not connected yet. No order can be placed.':'The store is empty. Purchases are not available yet.';
  }
  for(const category of [...new Set(products.map(p=>p.category).filter(Boolean))]){const option=create('option',category);option.value=category;$('storeCategory').append(option);}
  document.querySelectorAll('[data-store-view]').forEach(b=>b.addEventListener('click',()=>view(b.dataset.storeView)));
  $('storeCheckoutButton').addEventListener('click',()=>{if(cart.length)view('checkout');});
  $('storeSearch').addEventListener('input',renderProducts);$('storeCategory').addEventListener('change',renderProducts);$('storeSort').addEventListener('change',renderProducts);
  save();renderProducts();renderCart();
})();
