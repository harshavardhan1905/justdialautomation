import express from 'express';
import { Sequelize, DataTypes } from 'sequelize';
import axios from 'axios';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
app.use(express.json()); 
app.use(express.urlencoded({ extended: true }));

// 1. DATABASE SETUP (MySQL via Sequelize)
// This will connect to your MySQL database using credentials from the .env file
const sequelize = new Sequelize(
  process.env.MYSQL_DATABASE, 
  process.env.MYSQL_USER, 
  process.env.MYSQL_PASSWORD, 
  {
    host: process.env.MYSQL_HOST,
    dialect: 'mysql',
    logging: false, // Set to console.log to see the raw SQL queries
  }
);

// Define the SQL Table Structure
const Lead = sequelize.define('Lead', {
  leadId: { type: DataTypes.STRING },
  customerName: { type: DataTypes.STRING },
  customerMobile: { type: DataTypes.STRING },
  customerEmail: { type: DataTypes.STRING },
  category: { type: DataTypes.STRING },
  city: { type: DataTypes.STRING },
  rawPayload: { type: DataTypes.JSON }, // Stores the exact JSON sent by Justdial
  whatsappStatus: { type: DataTypes.STRING, defaultValue: 'Pending' },
  whatsappMessageId: { type: DataTypes.STRING }
});

// Authenticate and auto-create the table if it doesn't exist
sequelize.authenticate()
  .then(() => {
    console.log('Connected to MySQL successfully.');
    return sequelize.sync({ alter: true }); // Syncs the model to the database
  })
  .then(() => console.log('MySQL Leads table is ready.'))
  .catch(err => console.error('MySQL connection error:', err));


// 2. WHATSAPP METRICS / UTILITY FUNCTION
async function sendWhatsAppTemplate(mobileNumber, customerName) {
  const metaUrl = `https://graph.facebook.com/${process.env.META_API_VERSION}/${process.env.META_PHONE_NUMBER_ID}/messages`;
  
  let formattedMobile = mobileNumber.replace(/\D/g, '');
  if (formattedMobile.length === 10) {
    formattedMobile = `91${formattedMobile}`;
  }

  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: formattedMobile,
    type: "template",
    template: {
      name: process.env.META_WHATSAPP_TEMPLATE_NAME,
      language: { code: "en" },
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: customerName } 
          ]
        }
      ]
    }
  };

  try {
    const response = await axios.post(metaUrl, payload, {
      headers: {
        'Authorization': `Bearer ${process.env.META_ACCESS_TOKEN}`,
        'Content-Type': 'application/json'
      }
    });
    return { success: true, messageId: response.data.messages[0].id };
  } catch (error) {
    console.error('Meta API Error Details:', error.response ? error.response.data : error.message);
    return { success: false, error: error.message };
  }
}

// 3. THE JUSTDIAL WEBHOOK ENDPOINT
app.post('/api/webhooks/justdial', async (req, res) => {
  try {
    const { leadid, name, mobile, email, category, city } = req.body;

    if (!mobile) {
      return res.status(400).json({ status: 'error', message: 'Mobile number missing' });
    }

    console.log(`New Lead Received from Justdial: ${name} (${mobile})`);

    // Step A: Save to MySQL immediately
    const newLead = await Lead.create({
      leadId: leadid || 'N/A',
      customerName: name || 'Valued Customer',
      customerMobile: mobile,
      customerEmail: email || '',
      category: category || 'Farmhouse Inquiry',
      city: city || 'Hyderabad',
      rawPayload: req.body
    });

    // Step B: Trigger WhatsApp Asynchronously
    sendWhatsAppTemplate(mobile, newLead.customerName).then(async (waResult) => {
      if (waResult.success) {
        newLead.whatsappStatus = 'Sent';
        newLead.whatsappMessageId = waResult.messageId;
      } else {
        newLead.whatsappStatus = 'Failed';
      }
      await newLead.save(); // Updates the SQL row
    });

    // Step C: Return 200 OK immediately
    return res.status(200).json({ status: 'success', message: 'Lead received' });

  } catch (error) {
    console.error('Webhook Server Error:', error);
    return res.status(500).json({ status: 'error', message: 'Internal Server Error' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Webhook server listening on port ${PORT}`);
});