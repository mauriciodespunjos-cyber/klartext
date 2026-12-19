// Contenido de Klartext: tutores, metas, lecciones y escenarios.
// "gender" sirve para elegir la voz de cada tutor en cada proveedor de voz.
export const TUTORS = {
  lena:   { id: 'lena',   name: 'Lena',        city: 'Berlín',   gender: 'f', persona: 'cercana, paciente y animadora; celebra cada progreso', shapes: ['#2448C8', '#F5C518', 'circle'], pitch: 1.15 },
  jonas:  { id: 'jonas',  name: 'Jonas',       city: 'Hamburgo', gender: 'm', persona: 'bromista, rápido y curioso; hace preguntas divertidas', shapes: ['#D23F31', '#FFFFFF', 'tri'], pitch: 0.9 },
  albers: { id: 'albers', name: 'Frau Albers', city: 'Múnich',   gender: 'f', persona: 'formal y precisa; usa siempre "Sie" y corrige con detalle', shapes: ['#141C2E', '#F5C518', 'square'], pitch: 1.0 },
  mehmet: { id: 'mehmet', name: 'Mehmet',      city: 'Colonia',  gender: 'm', persona: 'relajado y amable; le encantan el fútbol y la comida', shapes: ['#1E8A5A', '#F5C518', 'half'], pitch: 0.85 },
};

export const GOALS = {
  viajes: { label: 'Viajes', em: '✈️', d: 'Moverte, alojarte y comer en Alemania', units: [
    ['Llegar y moverse', [['Palabras del aeropuerto', 'vocab'], ['En el control de pasaportes', 'talk'], ['Comprar un billete de tren', 'role'], ['Preguntas con W: wo, wann, wie', 'grammar']]],
    ['Alojamiento', [['El hotel', 'vocab'], ['Check-in en el hotel', 'role'], ['Hay un problema en la habitación', 'talk'], ['Verbos modales: können y möchten', 'grammar']]],
    ['Comer fuera', [['La carta del restaurante', 'vocab'], ['Pedir en un restaurante', 'role'], ['Pagar la cuenta y dar propina', 'talk'], ['Acusativo: einen, eine, ein', 'grammar']]],
    ['Explorar la ciudad', [['Direcciones y lugares', 'vocab'], ['Preguntar el camino', 'role'], ['Visita a un museo', 'talk'], ['Preposiciones de lugar', 'grammar']]],
  ]},
  vivir: { label: 'Vivir en Alemania', em: '🏠', d: 'Trámites, vivienda y vida diaria', units: [
    ['Primeros pasos', [['Presentarse', 'vocab'], ['Conocer a los vecinos', 'talk'], ['La Anmeldung en la oficina', 'role'], ['sein y haben', 'grammar']]],
    ['Vivienda', [['El piso y los muebles', 'vocab'], ['Visitar una WG', 'role'], ['Hablar con el casero', 'talk'], ['Verbos separables', 'grammar']]],
    ['Día a día', [['En el supermercado', 'vocab'], ['En la farmacia', 'role'], ['Cita con el médico', 'talk'], ['Dativo básico', 'grammar']]],
    ['Vida social', [['Tiempo libre', 'vocab'], ['Hacer planes con amigos', 'talk'], ['Invitar a alguien', 'role'], ['Perfekt con haben y sein', 'grammar']]],
  ]},
  trabajo: { label: 'Trabajo y carrera', em: '💼', d: 'Oficina, reuniones y entrevistas', units: [
    ['Presentación profesional', [['Profesiones', 'vocab'], ['Hablar de tu trabajo', 'talk'], ['Small talk con colegas', 'role'], ['Sie o du', 'grammar']]],
    ['La oficina', [['Herramientas de oficina', 'vocab'], ['Una llamada telefónica', 'role'], ['Organizar una reunión', 'talk'], ['Subordinadas con weil y dass', 'grammar']]],
    ['Entrevista', [['Vocabulario del CV', 'vocab'], ['Entrevista de trabajo', 'role'], ['Tus puntos fuertes', 'talk'], ['Konjunktiv II de cortesía', 'grammar']]],
    ['Colaborar', [['Proyectos y plazos', 'vocab'], ['Dar tu opinión', 'talk'], ['Negociar un plazo', 'role'], ['Conectores: deshalb, trotzdem', 'grammar']]],
  ]},
  examen: { label: 'Examen (Goethe / telc)', em: '🎓', d: 'Preparar la parte oral del examen', units: [
    ['Sprechen, parte 1', [['Datos personales', 'vocab'], ['Presentarte al examinador', 'talk'], ['Preguntas con tarjetas', 'role'], ['El verbo en posición 2', 'grammar']]],
    ['Sprechen, parte 2', [['Temas cotidianos', 'vocab'], ['Hablar sobre un tema', 'talk'], ['Pedir algo con cortesía', 'role'], ['El imperativo', 'grammar']]],
    ['Planificar juntos', [['Expresiones para proponer', 'vocab'], ['Planear una fiesta en pareja', 'role'], ['Aceptar y rechazar', 'talk'], ['Futuro con werden', 'grammar']]],
    ['Argumentar', [['Opinión y argumentos', 'vocab'], ['Ventajas y desventajas', 'talk'], ['Un debate corto', 'role'], ['Comparativo y superlativo', 'grammar']]],
  ]},
};

export const TYPE_LABEL = { vocab: 'Vocabulario + conversación', talk: 'Conversación guiada', role: 'Role-play', grammar: 'Gramática', free: 'Charla libre' };

export const LEVELS = [
  ['A1', 'Principiante', 'Conozco pocas palabras o nada'],
  ['A2', 'Básico', 'Me presento y hago frases simples'],
  ['B1', 'Intermedio', 'Me defiendo en situaciones cotidianas'],
  ['B2', 'Intermedio alto', 'Hablo con soltura, quiero pulir'],
];

export const DAILY = [[5, '5 min', 'Ligero'], [10, '10 min', 'Constante'], [15, '15 min', 'Serio'], [20, '20 min', 'Intenso']];

export const INTERESTS = ['Música', 'Cine y series', 'Deportes', 'Fútbol', 'Cocina', 'Viajes', 'Tecnología', 'Arte', 'Naturaleza', 'Libros', 'Moda', 'Videojuegos', 'Historia', 'Negocios'];

export const SCENARIOS = [
  ['☕', 'Pedir un café', 'role', 'Pedir un café y algo de comer en una cafetería de Berlín; el tutor es el camarero'],
  ['🥨', 'En la panadería', 'role', 'Comprar pan y Brezeln en una Bäckerei; el tutor es el panadero'],
  ['📞', 'Llamar al médico', 'role', 'Pedir cita por teléfono en una consulta médica; el tutor es la recepcionista'],
  ['🍽️', 'Reservar mesa', 'role', 'Reservar una mesa en un restaurante por teléfono'],
  ['🌤️', 'Tu fin de semana', 'talk', 'Hablar de lo que hiciste el fin de semana pasado'],
  ['📺', 'Tu serie favorita', 'talk', 'Hablar de series y películas que te gustan'],
  ['🧾', 'Una queja en la tienda', 'role', 'Devolver un producto defectuoso en una tienda; el tutor es el dependiente'],
  ['🗺️', 'Pedir indicaciones', 'role', 'Preguntar a un transeúnte cómo llegar a la estación'],
  ['⚽', 'Hablar de fútbol', 'talk', 'Charlar sobre fútbol, la Bundesliga y tu equipo'],
  ['🍳', 'Cocinar juntos', 'talk', 'Explicar una receta de tu país y cocinar juntos'],
  ['🚆', 'Planear un viaje', 'talk', 'Planear un viaje de fin de semana por Alemania'],
  ['🤝', 'Entrevista rápida', 'role', 'Una entrevista de trabajo corta; el tutor es el reclutador'],
];
