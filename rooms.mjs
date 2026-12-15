export const apartmentTypes = [
  {id:'three-bedroom', label:'Three-Bedroom'},
  {id:'two-bedroom', label:'Two-Bedroom'},
  {id:'studio', label:'Studio'}
];

const layouts = {
  'three-bedroom': {bedrooms:3,capacity:6},
  'two-bedroom': {bedrooms:2,capacity:4},
  studio: {bedrooms:0,capacity:2}
};

// What each apartment comes with, from the MA Luxury price lists.
const kitchen = ['Microwave','Electric kettle','Pots, frying pan and knives','Plates, bowls, cups and cutlery'];
const workstation = 'Workstation with an office chair';
const bedroom = ['Queen-size bed','55-inch smart TV','1.5 HP air conditioning',workstation,'Mirror'];
const studioFeatures = {
  Studio: bedroom,
  Kitchenette: ['90-litre fridge','2-burner gas cooker',...kitchen],
  Also: ['Fire extinguisher','Dust bin']
};
function apartmentFeatures({seating='L-shaped sofa', extras=[], also=[]} = {}) {
  return {
    'Living room': ['65-inch smart TV','Home theatre',seating,'Marble stool',...extras],
    Bedrooms: bedroom.map(item => item===workstation
      ? `${workstation} in every bedroom`
      : item.replace('Queen-size bed','Queen-size beds').replace('55-inch smart TV','55-inch smart TV in every bedroom')),
    Kitchen: ['350-litre fridge','4-burner gas cooker','Kitchen hood',...kitchen.slice(0,2),'Electric blender',...kitchen.slice(2)],
    Also: ['Wi‑Fi router','Personal service intercom','Fire extinguisher',...also]
  };
}

function convertible(id, name, options) {
  const main = id+'-main';
  const studio = id+'-studio';
  return [
    {id:id+'-max', name:name+' Max', type:'three-bedroom', resources:[main,studio],
      description:'The full three-bedroom apartment with a living room, a fitted kitchen, two bedrooms and the connecting studio opened up as the third. Maximum 6 guests.',
      features:apartmentFeatures(options)},
    {id, name, type:'two-bedroom', resources:[main],
      description:'A two-bedroom apartment with a living room and a fitted kitchen. Maximum 4 guests. The door to the connecting studio stays locked.',
      features:apartmentFeatures(options)},
    {id:studio, name:name+' Studio', type:'studio', resources:[studio],
      description:'A studio with its own kitchenette and bathroom. Maximum 2 guests. The door to the connecting apartment stays locked.',
      features:studioFeatures}
  ].map(room => ({...room, group:id}));
}

// Nightly rates in naira.
// Standard rates apply on every night outside 16–31 December. Each entry applies from its date until the next.
const standardRates = [
  {from:'2000-01-01', rates:{
    'countryside-max':180000, 'westmont-max':150000, 'streamwood-max':130000, 'derry-max':130000,
    westmont:120000, streamwood:100000, derry:100000,
    'westmont-studio':70000, 'streamwood-studio':60000, 'derry-studio':50000, 'plydon-hills':50000, 'test-apartment':500}},
  {from:'2026-12-10', rates:{
    'countryside-max':200000, 'westmont-max':170000, 'streamwood-max':150000, 'derry-max':140000,
    westmont:150000, streamwood:130000, derry:120000,
    'westmont-studio':80000, 'streamwood-studio':70000, 'derry-studio':60000, 'plydon-hills':50000, 'test-apartment':500}}
];
// December peak rates: the nights of 16–31 December, every year (from 15 December in 2026, see pricing.js).
const decemberRates = {
  'countryside-max':250000, 'westmont-max':230000, 'streamwood-max':220000, 'derry-max':210000,
  westmont:180000, streamwood:160000, derry:150000,
  'westmont-studio':100000, 'streamwood-studio':80000, 'derry-studio':70000, 'plydon-hills':60000, 'test-apartment':500
};

// Included in every MA Luxury apartment (studios have standard YouTube, apartments YouTube Premium).
export const amenities = ['wifi','tv','netflix','youtube','ac','power'];
const cautionFeeKobo = 5_000_000;

export const rooms = [
  {id:'countryside-max', name:'Countryside Max', type:'three-bedroom', resources:['countryside'],
    description:'A three-bedroom apartment with a living room and fireplace, a fitted kitchen and a lounge with a swing chair. Maximum 6 guests.',
    features:apartmentFeatures({seating:'Luxurious leather chairs', extras:['Fireplace'], also:['Lounge with a swing chair']})},
  ...convertible('westmont','Westmont',{seating:'Luxurious leather chairs', extras:['Fireplace']}),
  ...convertible('derry','Darien'),
  ...convertible('streamwood','Streamwood'),
  {id:'plydon-hills', name:'Clarendon Hills Studio', type:'studio', resources:['plydon-hills'],
    description:'A standalone studio with its own kitchenette and bathroom. Maximum 2 guests.',
    features:studioFeatures},
  // ₦500 apartment for testing online payment. Unlisted: only reachable at /apartment/test-apartment.
  {id:'test-apartment', name:'Test Apartment', type:'studio', resources:['test-apartment'], unlisted:true,
    description:'For testing payments only. This is not a real apartment.',
    features:studioFeatures}
].map(room => {
  const rates = {standard:standardRates.map(({from,rates})=>({from,rate:rates[room.id]})), december:decemberRates[room.id]};
  const own = room.type==='studio' ? amenities : amenities.map(key => key==='youtube' ? 'youtube-premium' : key);
  return {...layouts[room.type],...room,rates,amenities:own,cautionFeeKobo:room.unlisted ? 0 : cautionFeeKobo};
});

// Keep historic preview reservations and printed QR links readable.
export const legacyRooms = [
  {id:'201',name:'The Residence',type:'three-bedroom'},
  {id:'301',name:'The Grand Suite',type:'two-bedroom'},
  {id:'101',name:'The Studio',type:'studio'}
].map(room => ({...layouts[room.type],...room,resources:[room.id],retired:true}));

const picture = (file, label, text = '') => ({src:`/previews/${file}.webp`,label,text});
const bathroom = picture('shared-bathroom-full','Bathroom','Marble-look tiling and a lit vanity mirror.');
const studioKitchen = picture('shared-studio-kitchen-full','Kitchenette','A fitted kitchenette with a sink, gas hob and microwave.');
const layoutsForPhotos = (id, apartment, {
  photoPrefix = id, extras = [], apartmentBathroom = bathroom,
  studioKitchenette = studioKitchen, studioBathroom = bathroom, studioExtras = []
} = {}) => {
  const studioBedroom = picture(`${photoPrefix}-studio-bedroom-full`,'Bedroom');
  const studioDesk = picture(`${photoPrefix}-studio-desk-full`,'TV and desk');
  const maxStudioPhotos = [studioKitchenette,...studioExtras];
  if (studioBathroom && studioBathroom !== bathroom) maxStudioPhotos.push(studioBathroom);
  return {
    [id]: {scenes:[...apartment,apartmentBathroom],extras},
    [id+'-max']: {
      scenes:[...apartment,{...studioBedroom,label:'Studio bedroom'},apartmentBathroom],
      extras:[
        ...extras,{...studioDesk,label:'Studio TV and desk'},
        ...maxStudioPhotos.map(scene => ({...scene,label:`Studio ${scene.label.toLowerCase()}`}))
      ]
    },
    [id+'-studio']: {
      scenes:[studioBedroom,studioDesk,studioKitchenette,...(studioBathroom ? [studioBathroom] : [])],
      ...(studioExtras.length ? {extras:studioExtras} : {})
    }
  };
};

export const roomPhotography = {
  'countryside-max': {
    scenes:[
      {
        ...picture('countryside-living-full','Living room','A sectional sofa and a wall-mounted TV.'),
        views:[
          picture('countryside-living-full','Wide view'),
          picture('countryside-living-fireplace-full','TV and fireplace')
        ]
      },
      picture('countryside-kitchen-full','Kitchen','A fitted kitchen with a gas hob, an oven and a microwave.'),
      picture('countryside-bedroom-one-full','Bedroom','All three bedrooms share the same layout.'),
      picture('countryside-workstation-full','Bedroom workstation','Every bedroom has a workstation with an office chair.'),
      {
        ...picture('countryside-bathroom-shower-full','Bathroom'),
        views:[
          picture('countryside-bathroom-shower-full','Shower'),
          picture('countryside-bathroom-vanity-full','Sink')
        ]
      },
      picture('countryside-hallway-full','Hallway'),
      picture('countryside-lounge-alt-full','Lounge','A lounge with a swing chair and seating.')
    ],
    extras:[
      picture('countryside-bedroom-confirmed-full','Another view of a bedroom'),
      picture('countryside-bedroom-two-full','Second bedroom'),
      picture('countryside-bedroom-three-full','Third bedroom'),
      picture('countryside-living-alt-full','Living room from the hallway'),
      picture('countryside-tv-full','Living room TV'),
      picture('countryside-kitchen-alt-full','Kitchen from the far end')
    ]
  },
  ...layoutsForPhotos('westmont',[
    picture('westmont-living-full','Living room'),
    picture('westmont-kitchen-full','Kitchen'),
    picture('westmont-bedroom-full','Bedroom','Both main bedrooms share this layout.'),
    picture('westmont-workstation-full','Workstation','Each bedroom has a desk and an office chair.')
  ],{
    apartmentBathroom:picture('westmont-bathroom-full','Bathroom','A glass-enclosed shower and a lit vanity mirror.'),
    extras:[picture('westmont-hallway-full','Hallway')],
    studioKitchenette:picture('westmont-studio-kitchenette-full','Kitchenette',studioKitchen.text),
    studioBathroom:picture('westmont-studio-bathroom-full','Bathroom','A glass-enclosed shower and a lit vanity mirror.'),
    studioExtras:[picture('westmont-studio-kitchenette-detail','Kitchenette close-up')]
  }),
  ...layoutsForPhotos('streamwood',[
    picture('streamwood-living-full','Living room'),
    picture('streamwood-living-alt-full','Living room TV wall'),
    picture('streamwood-kitchen-full','Kitchen'),
    picture('streamwood-bedroom-full','Bedroom','Both main bedrooms share this layout.'),
    picture('streamwood-workstation-full','Bedroom workstation','Every bedroom has a workstation with an office chair.')
  ],{
    apartmentBathroom:picture('streamwood-bathroom-full','Bathroom','A glass-enclosed shower and a lit vanity mirror.'),
    studioKitchenette:picture('streamwood-studio-kitchenette-full','Kitchenette','A fitted kitchenette with a sink, cooktop and microwave.'),
    studioBathroom:null
  }),
  ...layoutsForPhotos('derry',[
    picture('darien-living-full','Living room'),
    picture('darien-kitchen-full','Kitchen'),
    picture('darien-bedroom-one-full','Bedroom','Both main bedrooms share this layout.'),
    picture('darien-workstation-full','Bedroom workstation','Every bedroom has a workstation with an office chair.'),
    picture('darien-hallway-full','Hallway'),
    picture('darien-balcony-full','Balcony seating')
  ],{
    photoPrefix:'darien',
    apartmentBathroom:picture('darien-bathroom-full','Bathroom','A glass-enclosed shower and a lit vanity mirror.'),
    extras:[
      picture('darien-bedroom-confirmed-full','Another view of a bedroom'),
      picture('darien-kitchen-alt-full','Kitchen from the entrance')
    ],
    studioKitchenette:picture('darien-studio-kitchenette-full','Kitchenette','A fitted kitchenette with a sink, cooktop and microwave.'),
    studioBathroom:picture('darien-studio-bathroom-full','Bathroom','A glass-enclosed shower and a vanity.')
  }),
  'plydon-hills': {
    scenes:[
      picture('clarendon-studio-bedroom-full','Bedroom'),
      picture('clarendon-television-full','TV and workstation'),
      picture('clarendon-kitchen-full','Kitchenette'),
      picture('clarendon-bathroom-full','Bathroom'),
      picture('clarendon-hills-outdoor-lounge','Outdoor sit-out','An outdoor seating area with views over the neighbourhood.')
    ]
  },
  'test-apartment': {scenes:[picture('clarendon-bedroom-full','Bedroom')]}
};
