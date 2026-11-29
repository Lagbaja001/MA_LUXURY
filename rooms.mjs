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

const prices = {
  'countryside-max': [180000,250000],
  'westmont-max': [150000,230000],
  'streamwood-max': [130000,210000],
  'derry-max': [130000,210000],
  westmont: [120000,180000],
  streamwood: [100000,150000],
  derry: [100000,150000],
  'westmont-studio': [70000,100000],
  'streamwood-studio': [60000,80000],
  'derry-studio': [50000,70000],
  'plydon-hills': [50000,70000]
};

export const rooms = [
  {id:'countryside-max', name:'Countryside Max', type:'three-bedroom', resources:['countryside'],
    description:'A three-bedroom apartment.'},
  ...convertible('westmont','Westmont'),
  ...convertible('derry','Darien'),
  ...convertible('streamwood','Streamwood'),
  {id:'plydon-hills', name:'Clarendon Hills Studio', type:'studio', resources:['plydon-hills'],
    description:'A standalone studio apartment.'}
].map(room => {
  const [normal,december] = prices[room.id];
  return {...layouts[room.type],...room,rates:{normal,december}};
});

// Keep historic preview reservations and printed QR links readable.
export const legacyRooms = [
  {id:'201',name:'The Residence',type:'three-bedroom'},
  {id:'301',name:'The Grand Suite',type:'two-bedroom'},
  {id:'101',name:'The Studio',type:'studio'}
].map(room => ({...layouts[room.type],...room,resources:[room.id],retired:true}));
