/* Estúdio Gecê — interações leves, sem dependências */
(function () {
  "use strict";

  var y = document.querySelector("[data-year]");
  if (y) y.textContent = new Date().getFullYear();

  var toggle = document.querySelector(".nav-toggle");
  var nav = document.querySelector(".nav");
  if (toggle && nav) {
    toggle.addEventListener("click", function () {
      var open = nav.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
    });
    nav.addEventListener("click", function (e) {
      if (e.target.tagName === "A") nav.classList.remove("is-open");
    });
  }

  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var targets = [].slice.call(document.querySelectorAll(".reveal"));

  function revealAll() { targets.forEach(function (el) { el.classList.add("is-in"); }); }

  if (reduce || !("IntersectionObserver" in window)) { revealAll(); return; }

  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (entry.isIntersecting) { entry.target.classList.add("is-in"); io.unobserve(entry.target); }
    });
  }, { threshold: 0.08, rootMargin: "0px 0px -6% 0px" });

  var vh = window.innerHeight || document.documentElement.clientHeight;
  targets.forEach(function (el) {
    if (el.getBoundingClientRect().top < vh) { el.classList.add("is-in"); }
    else { io.observe(el); }
  });

  // trava final: garante que nada fique escondido
  setTimeout(revealAll, 2000);
})();

/* Projetos — rolagem lateral fluida: roda do mouse na horizontal + arrastar */
(function () {
  "use strict";
  var list = document.querySelector(".projects-list");
  if (!list) return;

  // roda vertical do mouse -> rolagem horizontal
  list.addEventListener("wheel", function (e) {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      list.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  }, { passive: false });

  // arrastar (pointer) para rolar
  var down = false, startX = 0, startLeft = 0, moved = false;
  list.addEventListener("pointerdown", function (e) {
    if (e.pointerType === "touch") return; // no toque, a rolagem nativa dá conta
    if (e.button !== undefined && e.button !== 0) return;
    down = true; moved = false; startX = e.clientX; startLeft = list.scrollLeft;
  });
  window.addEventListener("pointermove", function (e) {
    if (!down) return;
    var dx = e.clientX - startX;
    if (!moved) {
      if (Math.abs(dx) < 6) return; // ainda pode ser um clique parado
      moved = true;
      list.classList.add("is-dragging");
    }
    list.scrollLeft = startLeft - dx;
  });
  function endDrag() {
    down = false; list.classList.remove("is-dragging");
  }
  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", endDrag);
  // evita que o arrasto vire clique de navegação no card
  list.addEventListener("click", function (e) {
    if (moved) { e.preventDefault(); e.stopPropagation(); }
    moved = false;
  }, true);
})();
