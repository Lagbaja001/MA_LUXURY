export const apartmentTypes = [
  {id:'three-bedroom', label:'Three Bedrooms'},
  {id:'two-bedroom', label:'Two Bedrooms'},
  {id:'studio', label:'Studio'}
];

const layouts = {
  'three-bedroom': {bedrooms:3},
  'two-bedroom': {bedrooms:2},
  studio: {bedrooms:0}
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

export const rooms = [
  {id:'countryside-max', name:'Countryside Max', type:'three-bedroom', resources:['countryside'],
    description:'A three-bedroom apartment.'},
  ...convertible('westmont','Westmont'),
  ...convertible('derry','Derry'),
  ...convertible('streamwood','Streamwood'),
  {id:'plydon-hills', name:'Plydon Hills', type:'studio', resources:['plydon-hills'],
    description:'A standalone studio apartment.'}
].map(room => ({...layouts[room.type],...room}));

// Keep historic preview reservations and printed QR links readable.
export const legacyRooms = [
  {id:'201',name:'The Residence',type:'three-bedroom'},
  {id:'301',name:'The Grand Suite',type:'two-bedroom'},
  {id:'101',name:'The Studio',type:'studio'}
].map(room => ({...layouts[room.type],...room,resources:[room.id],retired:true}));
