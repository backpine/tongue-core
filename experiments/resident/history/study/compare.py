from run import bench
for i in range(4):
    for start in [0,1230]:
        for m in (['cli','lib'] if (i%2==0)==(start==0) else ['lib','cli']):
            bench(m,start,240,8,'-'+str(start)+'-'+str(i))
