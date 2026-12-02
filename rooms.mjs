export const apartmentTypes = [
  {id:'three-bedroom', label:'Three Bedrooms'},
  {id:'two-bedroom', label:'Two Bedrooms'},
  {id:'studio', label:'Studio'}
];

const layouts = {
  'three-bedroom': {bedrooms:3,capacity:6},
  'two-bedroom': {bedrooms:2,capacity:4},
  studio: {bedrooms:0,capacity:2}
};

function convertible(id, name) {
  const main = id+'-main';
  const studio = id+'-studio';
  return [
    {id:id+'-max', name:name+' Max', type:'three-bedroom', resources:[main,studio],
      description:'The full three-bedroom apartment with the connecting studio door open.'},
    {id, name, type:'two-bedroom', resources:[main],
      description:'The two-bedroom apartment with the connecting studio door closed.'},
    {id:studio, name:name+' Studio', type:'studio', resources:[studio],
      description:'The studio configuration with the connecting door to the two-bedroom apartment closed.'}
  ].map(room => ({...room, group:id}));
}

// Nightly rates in naira.
// Standard rates apply on every night outside 16–31 December. Each entry applies from its date until the next.
const standardRates = [
  {from:'2000-01-01', rates:{
    'countryside-max':180000, 'westmont-max':150000, 'streamwood-max':130000, 'derry-max':130000,
    westmont:120000, streamwood:100000, derry:100000,
    'westmont-studio':70000, 'streamwood-studio':60000, 'derry-studio':50000, 'plydon-hills':50000}},
  {from:'2027-01-01', rates:{
    'countryside-max':180000, 'westmont-max':150000, 'streamwood-max':140000, 'derry-max':130000,
    westmont:120000, streamwood:110000, derry:100000,
    'westmont-studio':70000, 'streamwood-studio':60000, 'derry-studio':55000, 'plydon-hills':45000}}
];
// December peak rates: the nights of 16–31 December, every year.
const decemberRates = {
  'countryside-max':250000, 'westmont-max':230000, 'streamwood-max':220000, 'derry-max':210000,
  westmont:180000, streamwood:160000, derry:150000,
  'westmont-studio':100000, 'streamwood-studio':80000, 'derry-studio':70000, 'plydon-hills':60000
};

// Included in every MA Luxury apartment.
export const amenities = ['wifi','tv','netflix','power'];

export const rooms = [
  {id:'countryside-max', name:'Countryside Max', type:'three-bedroom', resources:['countryside'],
    description:'A three-bedroom apartment.'},
  ...convertible('westmont','Westmont'),
  ...convertible('derry','Darien'),
  ...convertible('streamwood','Streamwood'),
  {id:'plydon-hills', name:'Clarendon Hills Studio', type:'studio', resources:['plydon-hills'],
    description:'A standalone studio apartment.'}
].map(room => {
  const rates = {standard:standardRates.map(({from,rates})=>({from,rate:rates[room.id]})), december:decemberRates[room.id]};
  return {...layouts[room.type],...room,rates,amenities};
});

// Keep historic preview reservations and printed QR links readable.
export const legacyRooms = [
  {id:'201',name:'The Residence',type:'three-bedroom'},
  {id:'301',name:'The Grand Suite',type:'two-bedroom'},
  {id:'101',name:'The Studio',type:'studio'}
].map(room => ({...layouts[room.type],...room,resources:[room.id],retired:true}));
