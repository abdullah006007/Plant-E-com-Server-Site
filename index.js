require('dotenv').config()
const express = require('express')
const cors = require('cors')
const cookieParser = require('cookie-parser')
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb')
const jwt = require('jsonwebtoken')

const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY)




const port = process.env.PORT || 3000
const app = express()
// middleware
const corsOptions = {
  origin: ['http://localhost:5173', 'http://localhost:5174'],
  credentials: true,
  optionSuccessStatus: 200,
}
app.use(cors(corsOptions))

app.use(express.json())
app.use(cookieParser())

const verifyToken = async (req, res, next) => {
  const token = req.cookies?.token

  if (!token) {
    return res.status(401).send({ message: 'unauthorized access' })
  }
  jwt.verify(token, process.env.ACCESS_TOKEN_SECRET, (err, decoded) => {
    if (err) {
      console.log(err)
      return res.status(401).send({ message: 'unauthorized access' })
    }
    req.user = decoded
    next()
  })
}



// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(process.env.MONGODB_URI, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
})
async function run() {

  // creating database and collection
  await client.connect();
  const db = client.db('plantDB')
  const plantsCollection = db.collection('plants')
  const ordersCollection = db.collection('orders')
  const usersCollection = db.collection('users')



  try {


    const verifyAdmin = async (req, res, next)=>{
      const email = req?.user?.email
      const user = await usersCollection.findOne({email})
      if(!user || user?.role !== 'admin') return res.status(403).send({message: 'admin only action'})
      next()
    }





    // Generate jwt token
    app.post('/jwt', async (req, res) => {
      const email = req.body
      const token = jwt.sign(email, process.env.ACCESS_TOKEN_SECRET, {
        expiresIn: '365d',
      })
      res
        .cookie('token', token, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'strict',
        })
        .send({ success: true })
    })
    // Logout
    app.get('/logout', async (req, res) => {
      try {
        res
          .clearCookie('token', {
            maxAge: 0,
            secure: process.env.NODE_ENV === 'production',
            sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'strict',
          })
          .send({ success: true })
      } catch (err) {
        res.status(500).send(err)
      }
    })







    // ====================================API STARTED=================================



    // add a plant in DB
    app.post('/add-plant', async (req, res) => {
      const plant = req.body
      plant.quantity = Number(plant.quantity); // ensure number
      plant.price = Number(plant.price);
      const result = await plantsCollection.insertOne(plant)
      res.send(result)

    })


    // get data from db
    app.get('/plants', async (req, res) => {
      const result = await plantsCollection.find().toArray()
      res.send(result)
    })



    // GET A SINGLE PLAN DATA FROM DB

    app.get('/plant/:id', async (req, res) => {
      const id = req.params.id
      const result = await plantsCollection.findOne({
        _id: new ObjectId(id),
      })

      res.send(result)

    })


    // create payment intent for order
    app.post('/create-payment-intent', async (req, res) => {

      const { plantId, quantity } = req.body

      const plant = await plantsCollection.findOne({ _id: new ObjectId(plantId) })

      if (!plant) return res.status(404).send({ message: 'plant not found' })
      const totalPrice = quantity * plant?.price * 100


      // stripe...
      const { client_secret } = await stripe.paymentIntents.create({
        amount: totalPrice,
        currency: 'usd',
        automatic_payment_methods: {
          enabled: true
        }
      })

      res.send({ clientSecret: client_secret })
    })



    // save or update user info in DB
    app.post('/user', async (req, res) => {
      const userData = req.body
      userData.role = 'customer'
      userData.created_at = new Date().toISOString()
      userData.last_loggedIn = new Date().toISOString()


      const query = {
        email: userData?.email
      }

      const alreadyExists = await usersCollection.findOne(query)

      console.log('user alreadyExists', !!alreadyExists);

      if (alreadyExists) {
        const result = await usersCollection.updateOne(query, { $set: { last_loggedIn: new Date().toISOString() } })
        return res.send(result)
      }


      console.log(userData);
      const result = await usersCollection.insertOne(userData)
      res.send(result)
    })


    // save order data order collection on Db
    app.post('/order', async (req, res) => {
      const orderData = req.body
      console.log(orderData);
      const result = await ordersCollection.insertOne(orderData)
      res.send(result)
    })


    // get all order info for customer 
    app.get('orders/customer/:email', verifyToken, async(req, res)=>{
      const email = req.params.email
      const filter = {email : email}
      const result = await ordersCollection.find({filter}).toArray()
      res.send(result)
    })


    // get all order info for seller 
    app.get('orders/seller/:email', verifyToken, async(req, res)=>{
      const email = req.params.email
      const filter = {email : email}
      const result = await ordersCollection.find({filter}).toArray()
      res.send(result)
    })




    // update Plant quantity(increase/decrease)
    app.patch('/quantity-update/:id', async (req, res) => {
      const id = req.params.id
      const { quantityToUpdate, status } = req.body
      const filter = { _id: new ObjectId(id) }

      let updateDoc = {
        $inc: {
          quantity: status === 'increase' ? Number(quantityToUpdate) : - Number(quantityToUpdate),
        }
      }

      const result = await plantsCollection.updateOne(filter, updateDoc)
      console.log(result);
      res.send(result)



    })


    // Get user role
    app.get('/user/role/:email', async (req, res) => {
      const email = req.params.email
      const result = await usersCollection.findOne({ email })
      if (!result) return res.status(404).send({ message: 'user not found' })
      res.send({ role: result.role })
    })




    // get all users for admin
    app.get('/all-users', verifyToken, async(req,res)=>{

      const filter = {
        email: {
          $ne: req?.user?.email
        },
      }

      const result = await usersCollection.find(filter).toArray()
      res.send(result)
    })
 


    // update user role
    app.patch('/user/role/update/:email', verifyToken, async(req, res)=>{

      const email = req.params.email
      const {role} = req.body
      console.log(role);
      const filter = {email: email}

      const updateDoc = {
        $set : {
           role, status: 'verified'
           
        }
      }

      const result = await usersCollection.updateOne(filter, updateDoc)
      res.send(result)

      console.log(result);
    })



    // become seller
    app.patch('/become-seller/:email', verifyToken, async(req, res)=>{

      const email = req.params.email
      const filter = {email: email}
      const updateDoc = {
        $set : {
           status: 'Requested'
           
        }
      }
      const result = await usersCollection.updateOne(filter, updateDoc)
      res.send(result)

      console.log(result);
    })



    // admin statistic
    app.get('/admin-statistic', verifyToken,  async(req,res)=>{
      const totalUser = await usersCollection.estimatedDocumentCount()
      const totalPlants = await plantsCollection.estimatedDocumentCount()
      const totalOrder = await ordersCollection.estimatedDocumentCount()


      //mongodb aggregation
      const result = await ordersCollection.aggregate([

        {
          //convert id into date
          $addFields: {
            createdAt : {$toDate: "$_id"},
          },
        },
        {
          //group data by date
          $group :{
            _id :{
              $dateToString :{
                format: '%Y-%m-%d',
                date: '$createdAt'
              },
            },
            revenue: { $sum : '$price'},
            totalOrder : {$sum : 1}
          },
        }



      ]).toArray()


      const chartData = result.map(data=>({
        date : data._id,
        revenue: data.revenue,
        totalOrder : data.totalOrder
      }))

      const totalRevenue = result.reduce((sum, data)=>sum+ data?.revenue,0)


      
      res.send({totalUser, totalPlants,totalOrder,totalRevenue, chartData})
    })



    // Send a ping to confirm a successful connection
    await client.db('admin').command({ ping: 1 })
    console.log(
      'Pinged your deployment. You successfully connected to MongoDB!'
    )
  } finally {
    // Ensures that the client will close when you finish/error
  }
}
run().catch(console.dir)

app.get('/', (req, res) => {
  res.send('Hello from plantNet Server..')
})

app.listen(port, () => {
  console.log(`plantNet is running on port ${port}`)
})
