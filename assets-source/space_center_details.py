"""Executed by generate_space_center.py in its Blender scene/helper namespace."""
foliage=mat('Coastal tree canopy',(.12,.24,.115));bark=mat('Tree trunks',(.22,.16,.10));paving=mat('Paving stone',(.49,.51,.46));yellow=mat('Taxiway yellow',(.95,.63,.08));black=mat('Rubber',(.025,.03,.03));light=mat('Airfield lamps',(.85,.92,.75));p=light.node_tree.nodes.get('Principled BSDF');p.inputs['Emission Color'].default_value=(.85,.92,.75,1);p.inputs['Emission Strength'].default_value=2
def beam(name,a,b,r,material):
 a,b=Vector(a),Vector(b);o=cyl(name,r,(b-a).length,(a+b)/2,material,8);o.rotation_euler=(b-a).to_track_quat('Z','Y').to_euler();return o
def label(text,pos,size,material,vertical=False):
 c=bpy.data.curves.new(text,'FONT');c.body=text;c.size=size;c.align_x='CENTER';c.extrude=.015;o=bpy.data.objects.new(text,c);bpy.context.collection.objects.link(o);o.location=pos;o.data.materials.append(material)
 if vertical:o.rotation_euler[0]=math.pi/2
 if parent:o.parent=parent
 bpy.ops.object.select_all(action='DESELECT');o.select_set(True);bpy.context.view_layer.objects.active=o;bpy.ops.object.convert(target='MESH')
def building(name,x,y,w,d,h):
 box(name+' plinth',(w+2,d+2,.5),(x,y,1.25),concrete)
 box(name,(w,d,h),(x,y,1.5+h/2),white,.2)
 box(name+' roof',(w+1,d+1,.5),(x,y,h+1.8),steel)
 for z in range(4,int(h)+1,4):
  box(name+' front glazing',(w-3,.2,1.8),(x,y-d/2-.12,z),glass)
  box(name+' side glazing',(.2,d-3,1.8),(x+w/2+.12,y,z),glass)
 for xx in range(int(x-w/2)+2,int(x+w/2),4):box(name+' facade mullion',(.2,.4,h-2),(xx,y-d/2-.25,h/2+2),concrete)
 for xx in [-w/4,w/4]:box(name+' air handler',(3,4,1.4),(x+xx,y,h+2.7),concrete,.1)
def car(x,y,color=white,truck=False):
 box('Service vehicle chassis',(2.2,5 if truck else 4,1),(x,y,1.9),color,.15)
 box('Vehicle cabin',(2,2,1),(x,y-1,2.8),color,.15)
 box('Vehicle windshield',(1.8,.1,.6),(x,y-2.06,2.9),glass)
 for dx in [-1.1,1.1]:
  for dy in [-1.4,1.4]:
   o=cyl('Vehicle wheel',.5,.28,(x+dx,y+dy,1.6),black,12);o.rotation_euler[1]=math.pi/2
def tree(x,y,h=7,ground=1):
 return # the game plants its own woodland (scenery-vegetation.ts); kept for reference
 cyl('Shelterbelt trunk',.35,h*.6,(x,y,ground+h*.3),bark,8)
 for dx,dy,z,r in [(0,0,h*.7,h*.37),(-1,0,h*.5,h*.25),(1,.6,h*.6,h*.28)]:
  bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1,radius=r,location=(x+dx,y+dy,ground+z));attach(bpy.context.object,'Wind shaped coastal tree',foliage)
def roadlink(a,b,width=8):
 x,y=a;xx,yy=b;length=math.hypot(xx-x,yy-y);o=box('Campus connecting road',(width,length,.1),((x+xx)/2,(y+yy)/2,1.07),road);o.rotation_euler[2]=-math.atan2(xx-x,yy-y)
 for side in [-1,1]:
  o=box('Road edge line',(.14,length-1,.015),((x+xx)/2,(y+yy)/2,1.13),paint);o.rotation_euler[2]=-math.atan2(xx-x,yy-y);o.location.x+=side*(width/2-.45)*(yy-y)/length;o.location.y-=side*(width/2-.45)*(xx-x)/length
 for i in range(1,int(length/12)):
  t=i*12/length;o=box('Road dash',(.18,4,.015),(x+(xx-x)*t,y+(yy-y)*t,1.13),paint);o.rotation_euler[2]=-math.atan2(xx-x,yy-y)
parent=bpy.data.objects['vab']
label('VAB',(-62,-6.85,57),5,white,True)
for x in range(-77,-45,4):box('Assembly wall panel rib',(.14,32,.25),(x,10,65.65),steel)
# East face (the one the launch pad sees), in front of the concrete side rib.
for y in range(-3,25,4):
 box('High bay side ribs',(.3,.22,44),(-42.85,y,42),steel)
 box('High bay clerestory',(.35,2.6,3),(-42.9,y,61),glass)
for z in [12,25,38,51]:
 box('Side maintenance walkway',(2,31,.22),(-81,10,z),steel)
 for y in range(-4,26,3):beam('Walkway guard post',(-81.8,y,z),(-81.8,y,z+1),.06,white)
 beam('Walkway railing',(-81.8,-5,z+1),(-81.8,25,z+1),.06,white)
box('VAB transporter deck',(14,18,2),(-62,-30,2.4),steel,.3)
for x in [-69,-55]:
 for y in [-36,-24]:box('Crawler track',(3,6,1.6),(x,y,1.9),black,.4)
for x in [-67,-57]:box('Crawler support',(1,15,1.2),(x,-30,4),yellow)
parent=bpy.data.objects['sph']
label('SPH',(62,-77.65,23),4,white,True)
for y in [-74,-68,-62,-56,-50,-44,-36]:
 for i in range(24):
  a=math.pi*i/24;b=math.pi*(i+1)/24
  beam('Hangar curved roof seam',(62+30.15*math.cos(a),y,18+14.15*math.sin(a)),(62+30.15*math.cos(b),y,18+14.15*math.sin(b)),.08,steel)
for x in [40,62,84]:
 box('Hangar apron stand line',(.2,13,.02),(x,-86,1.52),yellow)
 box('Hangar apron stop bar',(7,.2,.02),(x,-92,1.52),yellow)
car(93,-87,orange,True);car(86,-86)
parent=bpy.data.objects['tracking']
building('Mission operations',-175,-13,32,22,12)
label('MISSION CONTROL',(-175,-24.2,11),1.4,white,True)
for x,y in [(-151,20),(-122,28),(-160,47)]:
 cyl('Dish concrete apron',11,.15,(x,y,1.1),paving)
 for a in range(0,360,60):
  t=math.radians(a);beam('Reflector feed support',(x+8.8*math.cos(t),y+8.8*math.sin(t),13.8),(x,y,17.5),.09,steel)
parent=None
building('Administration',-118,-87,35,23,12)
building('Research wing',-170,-87,39,24,9)
building('Research cleanroom',-200,-82,16,34,15)
label('FLIGHT RESEARCH',(-170,-99.2,8),1.5,white,True)
building('Fire and rescue',-14,-92,28,18,7)
for x in [-23,-14,-5]:box('Rescue bay shutter',(7,.3,5),(x,-101.2,4),steel);car(x,-108,orange,True)
# Tower overlooks the taxiway; all glazing follows its octagonal cab.
cyl('Air traffic tower stem',3,22,(107,-47,12),concrete,8)
cyl('Air traffic balcony',7,1,(107,-47,23),steel,8)
cyl('Air traffic glazed cab',5.8,4,(107,-47,25.5),glass,8)
cyl('Air traffic roof',6.5,.7,(107,-47,28),white,8)
beam('Tower antenna',(107,-47,28),(107,-47,34),.1,steel)
for a in range(8):
 t=math.tau*a/8;beam('Cab window mullion',(107+5.8*math.cos(t),-47+5.8*math.sin(t),23.5),(107+5.8*math.cos(t),-47+5.8*math.sin(t),27.5),.12,white)
# Separated crawlerway, street network, parking and pedestrian approaches.
roadlink((-62,-40),(0,-40),14);roadlink((0,-40),(0,66),14);roadlink((0,66),(68,66),14)
for x in [-4,4]:box('Crawlerway gravel track',(3,106,.04),(x,13,1.16),sand)
roadlink((-215,-53),(-215,53));roadlink((-215,53),(-112,53));roadlink((-118,-53),(-118,-70));roadlink((-170,-53),(-170,-69));roadlink((-14,-53),(-14,-80))
box('Staff parking',(46,26,.12),(-170,-38,1.12),road)
for x in range(-190,-147,4):
 for y in [-47,-31]:box('Parking bay stripe',(.14,6,.02),(x,y,1.2),paint)
for x,y in [(-188,-44),(-180,-44),(-172,-44),(-160,-44),(-184,-30),(-168,-30),(-152,-30)]:car(x,y,white if x%3 else steel)
for x in range(-205,21,24):
 cyl('Street light pole',.16,8,(x,-61,5),steel,8);beam('Street light arm',(x,-61,9),(x,-58,9),.12,steel);box('Street luminaire',(1,2,.2),(x,-58,9),light)
for x in range(-210,20,20):tree(x,-118,6+(x%3))
for y in range(-115,100,18):tree(-235,y,7)
for x in range(-200,10,20):tree(x,94,6)
# Fuel depot behind the launch area, with pipes and containment berm.
box('Fuel depot containment',(50,30,1),(25,108,1.5),concrete)
for x in [8,24,40]:
 cyl('Propellant storage',5,13,(x,108,8.5),white)
 for z in [3,9,14]:cyl('Tank retaining band',5.08,.2,(x,108,z),steel)
 beam('Fuel manifold',(x,108,2),(x,92,2),.3,steel)
beam('Fuel transfer header',(8,92,2),(60,92,2),.4,steel)
for x in [-5,55]:box('Depot retaining wall',(.6,30,2),(x,108,2),concrete)
# Runway edge lighting and painted numbers, no false interactive facilities.
parent=bpy.data.objects['runway']
for x in range(-118,180,10):
 for y in [-157,-133]:cyl('Runway edge beacon',.22,.3,(x,y,1.3),light,8)
label('09',(-92,-149,1.24),5,paint);label('27',(150,-149,1.24),5,paint)
for y in range(-127,-94,8):box('Taxiway center line',(.3,5,.02),(60,y,1.2),yellow)
parent=None
# Breakwater and irregular rock edge soften the mainland/ocean boundary.
random.seed(167)
for i in range(85):
 y=-280+i*7;x=230+15*math.sin((y+40)/170)
 bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1,radius=random.uniform(1.4,3),location=(x+random.uniform(3,12),y,-.4));o=attach(bpy.context.object,'Coastal boulder',concrete);o.scale.z=.6
for x,y in [(180,15),(190,25),(180,35),(172,27)]:tree(x,y,5)
# Low dunes and wooded hills inland provide a horizon and a sense of scale.
meadow=mat('Dune meadow',(.29,.36,.20));hillgreen=mat('Inland vegetation',(.19,.29,.17))
def hill_height(x,y):
 edge=max(0,min(1,(y-120)/90,(800-y)/100,(150-x)/100,(x+900)/100))
 height=sum(h*math.exp(-((x-cx)/sx)**2-((y-cy)/sy)**2) for cx,cy,sx,sy,h in [(-380,380,210,180,45),(-70,480,160,170,60),(-650,570,220,150,75)])
 return .96+height*edge*edge
v=[];f=[];nx,ny=70,48
for j in range(ny+1):
 y=120+j*680/ny
 for i in range(nx+1):
  x=-900+i*1050/nx;v.append((x,y,hill_height(x,y)))
for j in range(ny):
 for i in range(nx):
  a=j*(nx+1)+i;f.append((a,a+1,a+nx+2,a+nx+1))
m=bpy.data.meshes.new('Continuous coastal terrain');m.from_pydata(v,[],f);m.update();o=bpy.data.objects.new('Continuous coastal terrain',m);bpy.context.collection.objects.link(o);attach(o,'Continuous coastal terrain',hillgreen)
for face in m.polygons:face.use_smooth=True
for i in range(70):
 x=random.uniform(-280,120);y=random.uniform(145,205)
 if x>-230:tree(x,y,random.uniform(5,9),hill_height(x,y))
# Small familiar objects make the scale of the industrial buildings legible.
beam('Flag pole',(-29,-28,1),(-29,-28,14),.12,steel)
box('Flag cloth',(4,.07,2),(-27,-28,12.6),orange)
beam('Windsock mast',(100,-116,1),(100,-116,7),.09,steel)
for i in range(5):
 a=(100+i*.5,-116,7-i*.1);b=(100+(i+1)*.5,-116,7-(i+1)*.1)
 beam('Windsock striped sleeve',a,b,.38-i*.045,orange if i%2==0 else white)

# --- r7: the buildings stop being boxes, and the campus gets the clutter of a working site. ---
def lattice(name,x,y,z0,z1,r0,r1,material,alt=None,bays=8):
 # Square lattice mast between two heights; `alt` paints every other bay (obstruction marking).
 pts=lambda z,r:[Vector((x+dx*r,y+dy*r,z)) for dx,dy in [(-1,-1),(1,-1),(1,1),(-1,1)]]
 low=pts(z0,r0)
 for i in range(1,bays+1):
  t=i/bays;high=pts(z0+(z1-z0)*t,r0+(r1-r0)*t);m=alt if alt and i%2==0 else material
  for j in range(4):
   beam(name+' leg',low[j],high[j],.09,m);beam(name+' lacing',low[j],high[(j+1)%4],.045,m);beam(name+' girt',high[j],high[(j+1)%4],.045,m)
  low=high
def container(x,y,z,material,turn=0):
 o=box('Shipping container',(2.44,6.06,2.59),(x,y,z+1.3),material,.04);o.rotation_euler[2]=turn
 return o
parent=bpy.data.objects['vab']
# Door surround, guide rails and a personnel door: the tall door reads as a door, not a painted rectangle.
box('VAB door header',(29,1.2,2.2),(-62,-6.5,53.6),concrete,.15)
for x in [-75.8,-48.2]:box('VAB door jamb',(1.6,1.2,53),(x,-6.5,27.5),concrete,.15)
for x in range(-72,-51,4):box('VAB door guide rail',(.3,.35,51),(x,-6.75,27),steel)
box('VAB door hazard sill',(26,.3,1.1),(-62,-6.85,2.1),yellow)
box('VAB personnel door',(1.4,.2,2.4),(-46,-6.15,3.1),steel);box('VAB door canopy',(2.6,1.4,.15),(-46,-6.7,4.5),orange)
# Girts at four heights and corner pilasters break the 64 m wall into storeys.
for z in [14,27,40,53]:
 box('VAB girt band',(35.5,.35,.7),(-62,26.1,z),concrete);box('VAB girt band',(.35,34.4,.7),(-81.05,10,z+1.5),concrete)
for z in [27,40,53]:box('VAB girt band',(.35,34.4,.7),(-42.85,10,z),concrete)
# Stair and lift core on the north-east corner, glazed up its east side.
box('VAB stair core',(6,6,60),(-40,24,31.5),white,.3);box('VAB stair core roof',(6.8,6.8,.5),(-40,24,61.8),steel)
box('VAB stair core glazing',(.25,2.2,54),(-36.95,24,31),glass)
for z in range(8,60,8):box('VAB stair core landing',(.3,2.6,.35),(-36.9,24,z),concrete)
# Roof: parapet, plant, exhaust stacks, a mast with a dish.
for x,y,w,d in [(-62,-5.8,35,.4),(-62,25.8,35,.4),(-79.3,10,.4,32),(-44.7,10,.4,32)]:box('VAB roof parapet',(w,d,1.3),(x,y,66.1),white)
for x,y in [(-74,2),(-74,18),(-50,2),(-50,20),(-66,22)]:box('VAB roof plant',(3.2,2.4,1.8),(x,y,66.5),concrete,.1)
for x in [-72,-70,-68]:cyl('VAB exhaust stack',.45,4,(x,-1,67.5),steel,10)
lattice('VAB roof mast',-47,-2,65.6,77,.9,.25,white,orange,6)
cyl('VAB roof dish',1.6,.3,(-47,-2,74),white,16).rotation_euler[0]=math.radians(70)
# Service pipes and a cable rack up the west wall, downpipes on the east.
for i,x in enumerate([-70,-69,-68]):cyl('VAB wall riser',.22,60,(x,26.5,31.5),steel if i else orange,8)
for y in [-2,22]:cyl('VAB downpipe',.16,17,(-27.85,y,10),steel,8)
for x,y in [(-90,-20),(-90,-13.5),(-87.3,-20),(-93,-27),(-90,-27)]:container(x,y,1.2,orange if x<-91 else steel)
container(-90,-17,3.8,white)
parent=bpy.data.objects['sph']
for x in [31.9,92.1]:
 for z in [5,9,13]:box('Hangar wall louvre',(.25,5,1.2),(x,-48,z),steel)
for x in [44,80]:cyl('Hangar roof ventilator',1.1,1.4,(x,-55,31.2 if abs(x-62)<8 else 29.3),steel,10)
for x,y in [(30,-98),(30,-91.5)]:container(x,y,1.5,white)
cyl('Hangar fuel bowser tank',1.2,5,(96,-97,3),white,12).rotation_euler[0]=math.pi/2
box('Hangar fuel bowser chassis',(2.3,7,.5),(96,-97.5,1.9),steel)
parent=bpy.data.objects['tracking']
lattice('Telemetry mast',-137,9,1,43,2.2,.4,white,orange,10)
box('Telemetry mast footing',(6,6,.6),(-137,9,1.2),concrete)
cyl('Telemetry mast dish',1.4,.3,(-137,7.6,30),white,16).rotation_euler[0]=math.pi/2
box('Mission operations entrance canopy',(8,3,.3),(-175,-25.5,5),orange,.08)
for x in [-178.5,-171.5]:cyl('Canopy column',.15,3.4,(x,-26.6,3.2),steel,8)
for x,y in [(-188,-2),(-183,-2)]:box('Operations roof chiller',(4,5,2.2),(x,y,14.9),concrete,.1)
parent=None
# Substation with two pylons beside the fuel depot.
box('Substation yard',(26,18,.12),(25,140,1.1),paving)
for x in [17,25,33]:
 box('Transformer',(3.4,2.6,3),(x,140,2.7),steel,.15);box('Transformer radiator',(3.8,.4,2.2),(x,138.4,2.5),concrete)
 for dx in [-1,0,1]:cyl('Transformer bushing',.12,1.2,(x+dx,140,4.8),white,6)
for x in [13,37]:lattice('Substation pylon',x,147,1,15,1.2,.5,steel,None,5);box('Pylon crossarm',(7,.25,.25),(x,147,13.5),steel)
for dy in [-3,0,3]:beam('Substation conductor',(13,147+dy*.9,13.6),(37,147+dy*.9,13.6),.03,steel)
for x in range(12,39,4):
 for y in [131,149]:beam('Substation fence post',(x,y,1),(x,y,3.2),.06,steel)
# A second car park by the VAB annex, a bus, and a guard house with a barrier on the avenue.
box('VAB staff parking',(28,16,.12),(-22,-17,1.12),road)
for x in range(-35,-8,3):box('Parking bay stripe',(.14,5.5,.02),(x,-21,1.2),paint)
for i,x in enumerate([-33.5,-30.5,-24.5,-21.5,-18.5,-12.5]):car(x,-21,[white,steel,white,orange,white,steel][i])
box('Staff bus',(2.6,10,2.6),(-10.5,-12.5,2.6),white,.2);box('Staff bus windows',(2.65,8.4,.8),(-10.5,-12.5,3.3),glass)
box('Guard house',(4,5,3),(-222,-45,2.6),white,.15);box('Guard house roof',(5.4,6.4,.3),(-222,-45,4.25),steel);box('Guard house window',(4.1,3,1),(-222,-45,3.1),glass)
beam('Gate barrier',(-220,-47.5,2.1),(-220,-58.5,2.1),.09,orange);cyl('Gate barrier post',.25,1.4,(-220,-47.5,1.7),steel,8)
# Helipad, flagpoles at the administration building, more street lighting on the crawlerway.
cyl('Helipad',9,.12,(-140,-112,1.1),paving,32);label('H',(-140,-114,1.2),7,paint)
for a in range(0,360,30):
 t=math.radians(a);box('Helipad edge mark',(1.6,.3,.02),(-140+8.2*math.cos(t),-112+8.2*math.sin(t),1.18),yellow).rotation_euler[2]=t+math.pi/2
for x in [-124,-118,-112]:beam('Administration flag pole',(x,-72.5,1.4),(x,-72.5,11),.09,white);box('Administration flag',(2.6,.06,1.5),(x+1.4,-72.5,10),[orange,white,steel][(x+124)//6])
for y in range(-24,61,21):
 for x in [-9.5,9.5]:cyl('Crawlerway light pole',.14,9,(x,y,5.5),steel,6);box('Crawlerway luminaire',(1.6,.6,.2),(x-.6*(1 if x>0 else -1),y,9.9),light)
for x,y in [(110,-100),(118,-100),(126,-100)]:container(x,y,1.2,[orange,steel,white][int(x-110)//8],math.pi/2)
