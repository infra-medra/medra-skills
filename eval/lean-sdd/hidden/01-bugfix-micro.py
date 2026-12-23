from pagination import paginate
L=list(range(1,24))
chk("page1",paginate(L,1,5)==[1,2,3,4,5]); chk("page2",paginate(L,2,5)==[6,7,8,9,10]); chk("last",paginate(L,5,5)==[21,22,23]); chk("default",paginate(L)==L[:10])
