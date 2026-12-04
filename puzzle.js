/* =====================================================================
   ROMPECABEZAS NxM CON DRAG & DROP

   Idea general:
   1. El tablero es una grilla de NxM celdas. Cada celda tiene un número
      (índice) de 0 a (N*M - 1), contando de izquierda a derecha y de
      arriba hacia abajo.
   2. Cada pieza también tiene un índice: ese índice ES su ubicación
      correcta. La pieza 5 va en la celda 5.
   3. Al arrastrar una pieza sobre una celda, comparamos los dos índices:
      si coinciden, la pieza se queda; si no, vuelve a la bandeja.
   4. Todo el estado de la partida vive en un objeto (`estado`) que se
      guarda en localStorage para poder retomar la partida al recargar.
   ===================================================================== */

/* ---------------------------------------------------------------------
   CONSTANTES Y VARIABLES GLOBALES
   --------------------------------------------------------------------- */

// Tamaño fijo del tablero en píxeles. El tamaño de cada pieza se calcula
// dividiendo estos valores por la cantidad de columnas y filas.
const BW = 600;   // ancho del tablero (Board Width)
const BH = 400;   // alto del tablero (Board Height)

// Nombres ("claves") con los que guardamos datos en localStorage
const CLAVE_ESTADO = 'puzzle_estado';     // partida en curso
const CLAVE_RANKING = 'puzzle_ranking';   // tabla de mejores tiempos

// Atajo para no escribir document.getElementById(...) todo el tiempo
const $ = id => document.getElementById(id);

// Referencias a los elementos principales de la página
const tablero = $('tablero');
const bandeja = $('bandeja');
const crono = $('cronometro');

// `estado` guarda todo lo necesario para reconstruir la partida:
//   cols, filas  -> tamaño del tablero (N y M)
//   img          -> imagen del puzzle (en formato data URL, o sea, texto)
//   bandeja      -> lista de índices de piezas que todavía NO están ubicadas,
//                   en el orden en que aparecen en la bandeja
//   colocadas    -> lista de índices de piezas ya ubicadas correctamente
//   tiempo       -> milisegundos transcurridos de la partida
//   terminada    -> true cuando se completó el puzzle
let estado = null;

let inicio = 0;               // momento (en ms) desde el cual se cuenta el tiempo
let timer = null;             // referencia al setInterval del cronómetro
let piezaArrastrada = null;   // pieza que el usuario está arrastrando en este momento

/* ---------------------------------------------------------------------
   IMÁGENES
   --------------------------------------------------------------------- */

// Genera una imagen por defecto dibujando en un <canvas>, así el juego
// funciona sin depender de archivos externos.
function imagenPorDefecto() {
  const c = document.createElement('canvas');   // canvas que no se muestra en pantalla
  c.width = BW; c.height = BH;
  const g = c.getContext('2d');                 // "g" es el pincel para dibujar

  // Fondo con degradado diagonal de tres colores
  const grad = g.createLinearGradient(0, 0, BW, BH);
  grad.addColorStop(0, '#ff9a3c');
  grad.addColorStop(.5, '#c23a8f');
  grad.addColorStop(1, '#2b4cc2');
  g.fillStyle = grad; g.fillRect(0, 0, BW, BH);

  // Un "sol" (círculo blanco translúcido)
  g.fillStyle = 'rgba(255,255,255,.85)';
  g.beginPath(); g.arc(450, 120, 60, 0, Math.PI * 2); g.fill();

  // Dos "montañas" (triángulos oscuros)
  g.fillStyle = '#14213d';
  g.beginPath(); g.moveTo(0, BH); g.lineTo(150, 200); g.lineTo(280, BH); g.fill();
  g.beginPath(); g.moveTo(200, BH); g.lineTo(380, 150); g.lineTo(BW, BH); g.fill();

  // Texto para que cada pieza tenga algo reconocible
  g.fillStyle = '#fff'; g.font = 'bold 48px sans-serif';
  g.fillText('PUZZLE', 20, 60);

  // Convertimos el dibujo a texto (data URL) para poder usarlo como imagen
  // de fondo y guardarlo en localStorage.
  return c.toDataURL('image/jpeg', .85);
}

// Lee una imagen subida por el usuario y la ajusta a 600x400.
// Devuelve una Promesa porque leer y cargar archivos es asíncrono.
function cargarArchivo(file) {
  return new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = BW; c.height = BH;
        const g = c.getContext('2d');
        // Escalamos la imagen para que CUBRA todo el tablero sin deformarse
        // (igual que "background-size: cover") y la centramos; lo que
        // sobre por los bordes se recorta.
        const esc = Math.max(BW / img.width, BH / img.height);
        const w = img.width * esc, h = img.height * esc;
        g.drawImage(img, (BW - w) / 2, (BH - h) / 2, w, h);
        // Reducimos a JPEG para que ocupe poco espacio en localStorage
        resolve(c.toDataURL('image/jpeg', .8));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/* ---------------------------------------------------------------------
   FUNCIONES AUXILIARES
   --------------------------------------------------------------------- */

// Mezcla un array al azar (algoritmo de Fisher-Yates).
// Recorre de atrás hacia adelante e intercambia cada elemento con otro
// elegido al azar entre las posiciones anteriores.
function mezclar(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];   // intercambio de dos posiciones
  }
  return a;
}

// Convierte milisegundos a texto "mm:ss" (ej: 75000 -> "01:15")
function formato(ms) {
  const s = Math.floor(ms / 1000);                       // pasamos a segundos
  const min = String(Math.floor(s / 60)).padStart(2, '0'); // rellena con 0 a la izquierda
  const seg = String(s % 60).padStart(2, '0');
  return min + ':' + seg;
}

// Guarda el estado actual de la partida en localStorage.
// localStorage solo guarda texto, por eso usamos JSON.stringify.
// El try/catch evita que el juego se rompa si el almacenamiento está lleno.
function guardar() {
  try { localStorage.setItem(CLAVE_ESTADO, JSON.stringify(estado)); }
  catch (e) { console.warn('No se pudo guardar la partida', e); }
}

/* ---------------------------------------------------------------------
   CREACIÓN DE LA PARTIDA
   --------------------------------------------------------------------- */

// Arranca una partida nueva con el tamaño y la imagen indicados.
function nuevaPartida(cols, filas, img) {
  estado = {
    cols, filas, img,
    // [...Array(n).keys()] genera [0, 1, 2, ..., n-1]; luego se mezcla.
    // Así las piezas aparecen en la bandeja en orden aleatorio.
    bandeja: mezclar([...Array(cols * filas).keys()]),
    colocadas: [],     // al principio no hay ninguna pieza ubicada
    tiempo: 0,
    terminada: false
  };
  dibujar();           // construye tablero y piezas en pantalla
  iniciarCrono();      // empieza a contar el tiempo
  guardar();           // guarda el estado inicial
}

// Crea el elemento HTML de UNA pieza, a partir de su índice.
function crearPieza(i) {
  const { cols, filas, img } = estado;
  const w = BW / cols;     // ancho de una pieza
  const h = BH / filas;    // alto de una pieza

  const p = document.createElement('div');
  p.className = 'pieza';
  p.id = 'pieza-' + i;
  // data-indice guarda la ubicación correcta de la pieza.
  // Es el dato que comparamos contra el de la celda al soltarla.
  p.dataset.indice = i;
  p.style.width = w + 'px';
  p.style.height = h + 'px';

  // TRUCO DEL PUZZLE: todas las piezas usan la imagen COMPLETA como fondo
  // (a tamaño 600x400) pero desplazada para mostrar solo "su" trozo.
  //   columna de la pieza = i % cols               (resto de la división)
  //   fila de la pieza    = Math.floor(i / cols)   (parte entera)
  // Se desplaza el fondo en negativo para que el trozo correcto quede visible.
  p.style.backgroundImage = `url(${img})`;
  p.style.backgroundSize = `${BW}px ${BH}px`;
  p.style.backgroundPosition = `-${(i % cols) * w}px -${Math.floor(i / cols) * h}px`;

  // Para que un elemento se pueda arrastrar con la API Drag & Drop
  // hay que ponerle draggable = true.
  p.draggable = true;

  // EVENTO dragstart: se dispara cuando el usuario empieza a arrastrar.
  p.addEventListener('dragstart', e => {
    piezaArrastrada = p;    // recordamos cuál es, para usarla al soltar
    // dataTransfer es el "paquete" de datos que viaja con el arrastre.
    // Algunos navegadores exigen cargar algo para permitir el arrastre.
    e.dataTransfer.setData('text/plain', i);
    e.dataTransfer.effectAllowed = 'move';
    // setTimeout de 0 ms: si cambiamos el estilo de inmediato, la imagen
    // fantasma que se arrastra también saldría transparente.
    setTimeout(() => p.classList.add('arrastrando'), 0);
  });

  // EVENTO dragend: se dispara cuando termina el arrastre (se haya soltado
  // donde se haya soltado). Le quitamos el aspecto "semitransparente".
  p.addEventListener('dragend', () => p.classList.remove('arrastrando'));

  return p;
}

// Deja una pieza fija: ya no se puede volver a arrastrar.
function bloquear(p) {
  p.draggable = false;            // pierde la propiedad "arrastrable"
  p.classList.add('colocada');    // cambia su aspecto (sin borde, cursor normal)
}

// Dibuja en pantalla el tablero y las piezas según el `estado` actual.
// Se usa al crear una partida nueva y también al restaurar una guardada.
function dibujar() {
  const { cols, filas } = estado;

  // Vaciamos lo que hubiera de una partida anterior
  tablero.innerHTML = '';
  bandeja.innerHTML = '';

  // Definimos la grilla CSS: `cols` columnas y `filas` filas del tamaño justo
  tablero.style.gridTemplateColumns = `repeat(${cols}, ${BW / cols}px)`;
  tablero.style.gridTemplateRows = `repeat(${filas}, ${BH / filas}px)`;

  // Creamos las celdas del tablero (las zonas de destino)
  for (let i = 0; i < cols * filas; i++) {
    const celda = document.createElement('div');
    celda.className = 'celda';
    celda.dataset.indice = i;   // índice de la celda (se compara con el de la pieza)

    // EVENTO dragover: se dispara continuamente mientras una pieza está
    // encima de la celda. Por defecto el navegador NO permite soltar
    // elementos en cualquier lado; con preventDefault() habilitamos la zona.
    celda.addEventListener('dragover', e => {
      e.preventDefault();
      celda.classList.add('sobre');      // resaltado visual
    });
    // EVENTO dragleave: la pieza salió de la celda, quitamos el resaltado
    celda.addEventListener('dragleave', () => celda.classList.remove('sobre'));
    // EVENTO drop: el usuario soltó la pieza sobre la celda
    celda.addEventListener('drop', soltarEnCelda);

    tablero.appendChild(celda);
  }

  // Si estamos restaurando una partida, volvemos a poner las piezas que ya
  // estaban bien ubicadas, cada una dentro de su celda y bloqueada.
  estado.colocadas.forEach(i => {
    const p = crearPieza(i);
    bloquear(p);
    tablero.children[i].appendChild(p);   // la celda i es el hijo número i
  });

  // Ponemos las piezas pendientes en la bandeja, en el orden guardado
  estado.bandeja.forEach(i => bandeja.appendChild(crearPieza(i)));
}

/* ---------------------------------------------------------------------
   LÓGICA DE SOLTAR PIEZAS (DROP)
   --------------------------------------------------------------------- */

// Se ejecuta cuando el usuario suelta una pieza sobre una celda del tablero.
function soltarEnCelda(e) {
  e.preventDefault();   // evita comportamientos por defecto del navegador
  const celda = e.currentTarget;            // la celda donde se soltó
  celda.classList.remove('sobre');

  const p = piezaArrastrada;
  if (!p) return;                           // por seguridad: no hay pieza en juego
  const i = Number(p.dataset.indice);       // ubicación correcta de la pieza

  // ¿Es la celda correcta? Comparamos índice de pieza con índice de celda.
  // Además verificamos que la celda esté vacía (!celda.firstChild).
  if (i === Number(celda.dataset.indice) && !celda.firstChild) {
    // ----- ACIERTO -----
    celda.appendChild(p);    // la pieza se inserta en la celda
    bloquear(p);             // y deja de ser arrastrable

    // Actualizamos el estado: sale de "bandeja" y entra en "colocadas"
    estado.bandeja = estado.bandeja.filter(x => x !== i);
    estado.colocadas.push(i);
    guardar();

    // Si ya están todas las piezas ubicadas, termina la partida
    if (estado.colocadas.length === estado.cols * estado.filas) terminar();
  } else {
    // ----- ERROR -----
    // Efecto visual de error (se quita solo a los 300 ms)
    p.classList.add('error');
    setTimeout(() => p.classList.remove('error'), 300);
    // La pieza vuelve a la región de piezas por ubicar
    volverABandeja(p);
  }
  piezaArrastrada = null;    // ya no hay pieza en movimiento
}

// Devuelve una pieza a la bandeja y actualiza el estado.
function volverABandeja(p) {
  const i = Number(p.dataset.indice);
  bandeja.appendChild(p);    // appendChild MUEVE el elemento si ya existía en otro lado
  // Sacamos el índice de su posición anterior y lo ponemos al final,
  // para que el orden guardado coincida con el que se ve en pantalla.
  estado.bandeja = estado.bandeja.filter(x => x !== i);
  estado.bandeja.push(i);
  guardar();
}

// La bandeja también es una zona de destino: si el usuario suelta la pieza
// sobre la bandeja, simplemente queda allí.
bandeja.addEventListener('dragover', e => e.preventDefault());   // habilita soltar acá
bandeja.addEventListener('drop', e => {
  e.preventDefault();
  if (piezaArrastrada) volverABandeja(piezaArrastrada);
  piezaArrastrada = null;
});

/* ---------------------------------------------------------------------
   CRONÓMETRO
   --------------------------------------------------------------------- */

// Inicia (o reanuda) el cronómetro.
function iniciarCrono() {
  clearInterval(timer);                       // por si había un cronómetro corriendo
  // Restamos el tiempo ya acumulado al momento actual. Así, al restaurar una
  // partida guardada, el cronómetro CONTINÚA desde donde se había quedado.
  inicio = Date.now() - estado.tiempo;
  crono.textContent = formato(estado.tiempo);

  // Cada 1000 ms calculamos el tiempo transcurrido y lo mostramos.
  // Se calcula con Date.now() y no sumando 1 s por tick, porque
  // setInterval no es exacto y se iría desfasando.
  timer = setInterval(() => {
    estado.tiempo = Date.now() - inicio;
    crono.textContent = formato(estado.tiempo);
    guardar();    // guardamos seguido para no perder el tiempo si se cierra la pestaña
  }, 1000);
}

/* ---------------------------------------------------------------------
   FIN DE LA PARTIDA Y RANKING
   --------------------------------------------------------------------- */

// Se ejecuta cuando todas las piezas están bien ubicadas.
function terminar() {
  clearInterval(timer);          // frena el cronómetro
  estado.terminada = true;
  guardar();
  $('tiempoFinal').textContent = formato(estado.tiempo);
  $('dlgFin').showModal();       // abre el diálogo para pedir el nombre
}

// Evita que el usuario cierre el diálogo con la tecla Esc sin poner su nombre.
$('dlgFin').addEventListener('cancel', e => e.preventDefault());

// Se ejecuta al enviar el formulario del diálogo (botón "Guardar en el ranking").
$('formFin').addEventListener('submit', () => {
  // trim() quita espacios sobrantes; si queda vacío, usamos "Anónimo"
  const nombre = $('nombre').value.trim() || 'Anónimo';

  // Leemos el ranking actual, agregamos el nuevo resultado y ordenamos
  // de menor a mayor tiempo (el más rápido queda primero).
  const ranking = leerRanking();
  ranking.push({ nombre, tiempo: estado.tiempo, tam: `${estado.cols}x${estado.filas}` });
  ranking.sort((a, b) => a.tiempo - b.tiempo);

  // Guardamos solo los 10 mejores
  localStorage.setItem(CLAVE_RANKING, JSON.stringify(ranking.slice(0, 10)));
  // La partida ya terminó: borramos el estado guardado para no restaurarla
  localStorage.removeItem(CLAVE_ESTADO);

  $('nombre').value = '';
  mostrarRanking();
});

// Lee el ranking de localStorage. Si no existe o está dañado, devuelve [].
function leerRanking() {
  try { return JSON.parse(localStorage.getItem(CLAVE_RANKING)) || []; }
  catch { return []; }
}

// Dibuja la tabla del ranking en pantalla.
function mostrarRanking() {
  const tbody = document.querySelector('#ranking tbody');
  tbody.innerHTML = '';
  leerRanking().forEach((r, k) => {
    const tr = document.createElement('tr');
    // Una celda por columna: posición, nombre, tamaño y tiempo
    [k + 1, r.nombre, r.tam, formato(r.tiempo)].forEach(v => {
      const td = document.createElement('td');
      td.textContent = v;    // textContent (no innerHTML) evita inyectar HTML con el nombre
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
}

/* ---------------------------------------------------------------------
   EVENTOS DE LA INTERFAZ
   --------------------------------------------------------------------- */

// Botón "Nueva partida": lee el tamaño elegido, la imagen y arranca de cero.
$('btnNueva').addEventListener('click', async () => {
  // Fuerza que el valor esté entre 2 y 8; si el campo está vacío o es
  // inválido (parseInt da NaN), usa 2.
  const limitar = v => Math.min(8, Math.max(2, parseInt(v) || 2));
  const cols = limitar($('cols').value);
  const filas = limitar($('filas').value);
  $('cols').value = cols;       // mostramos el valor corregido en los inputs
  $('filas').value = filas;

  // Si el usuario eligió un archivo, lo usamos (await espera a que termine
  // de cargar). Si no, reutilizamos la imagen actual o la de por defecto.
  const archivo = $('archivo').files[0];
  const img = archivo ? await cargarArchivo(archivo)
                      : (estado ? estado.img : imagenPorDefecto());
  nuevaPartida(cols, filas, img);
});

/* ---------------------------------------------------------------------
   INICIO DEL JUEGO
   Al cargar la página: si hay una partida guardada la restauramos;
   si no, empezamos una nueva de 4x3.
   --------------------------------------------------------------------- */
function init() {
  mostrarRanking();

  // Intentamos leer la partida guardada (puede no existir o estar dañada)
  let guardado = null;
  try { guardado = JSON.parse(localStorage.getItem(CLAVE_ESTADO)); } catch {}

  // Verificamos que tenga la estructura esperada antes de usarla
  if (guardado && guardado.bandeja && guardado.colocadas) {
    estado = guardado;
    $('cols').value = estado.cols;      // reflejamos el tamaño en los inputs
    $('filas').value = estado.filas;
    dibujar();                          // reconstruye tablero y piezas

    if (estado.terminada) {
      // La partida estaba completa pero no se llegó a guardar el nombre:
      // volvemos a mostrar el diálogo.
      crono.textContent = formato(estado.tiempo);
      $('tiempoFinal').textContent = formato(estado.tiempo);
      $('dlgFin').showModal();
    } else {
      iniciarCrono();   // continúa desde el tiempo guardado
    }
  } else {
    nuevaPartida(4, 3, imagenPorDefecto());   // primera vez: partida de 4x3
  }
}
init();