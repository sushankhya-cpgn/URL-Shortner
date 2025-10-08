import { nanoid } from "nanoid";
import UrlObject from "../models/url.js";
import type { Request, Response } from "express";
import { AuthenticatedRequest } from "../middleware/authMiddleware.js";
import Redis from "ioredis";
import cron from "node-cron";

const redis = new Redis({
    port: 6379,
    host: "host.docker.internal",

});
export async function generateShortID(req: AuthenticatedRequest, res: Response) {
    const originalURL = req?.body?.url;
    const shorturl = nanoid(8);
    // const user_id = 
    try {
        await UrlObject.create({ shortID: shorturl, redirectURL: originalURL, creator: req.user_id });
        //Cache immediately for faster processing
        await redis.set(`url:${shorturl}`, originalURL, "EX", 60 * 60); // Cache for 1 hour
        return res.status(200).json({ message: 'Short URL CREATED', url: shorturl });
    }

    catch (error) {
        return res.status(400).json({ message: error });
    }

}

export async function getURL(req: Request, res: Response) {

    try {
        const short_url = req.params.url;
        console.log(short_url);
        const cachedURL = await redis.get(`url:${short_url}`);
        if (cachedURL) {
            console.log("Cache Hit");
            await redis.hincrby("clicks", short_url, 1);
            return res.status(200).redirect(cachedURL);
        }
        // Cache miss
        const result = await UrlObject.findOne({ shortID: short_url });
        if (!result) {
            return res.status(404).json({ message: "URL Not Found" });
        }
        console.log(result?.redirectURL)
        await redis.set(`url:${short_url}`, result?.redirectURL || "", "EX", 60 * 60); // Cache for 1 hour
        await redis.hincrby("clicks", short_url, 1);
        return res.status(200).redirect(result?.redirectURL || "")

    }
    catch (error) {
        return res.status(400).json({ message: error });
    }
}

export async function getmyurls(req: AuthenticatedRequest, res: Response) {

    try {
        const id = req.user_id;
        console.log(id);
        const all_urlsById = await UrlObject.find({ creator: id });
        const fields = all_urlsById.map((field) => {
            return {
                shortID: field.shortID,
                redirectURL: field.redirectURL,
                createdAt: field.createdAt,
                updatedAt: field.updatedAt
            }
        })
        console.log("All urls by id", all_urlsById);
        return res.status(200).json({ message: fields })
    }

    catch (error) {
        return res.status(400).json({ message: error })
    }

}

export async function getClicks(req: Request, res: Response) {
    try {
        const result = await UrlObject.findOne({ shortID: req.params.url });
        if (!result) {
            return res.status(404).json({ message: "URL Not Found" });
        }
        const redisClicks = await redis.hget("clicks", req.params.url);
        console.log("Redis Clicks",redisClicks);
        const totalClicks = (result?.visitHistory.length || 0) + (parseInt(redisClicks || "0"));
        console.log("Total Clicks", totalClicks);
        return res.status(200).json({ totalClicks: totalClicks, anaytics: result?.visitHistory })
    }
    catch (error) {
        return res.status(400).json({ message: error });
    }
}

export async function deleteShortURL(req: Request, res: Response) {
    try {
        const result = await UrlObject.deleteOne({ shortID: req.params.url });
        await redis.del(`url:${req.params.url}`);
        await redis.hdel("clicks",req.params.url);
        return res.status(200).json({ message: result });

    }
    catch (error) {
        return res.status(400).json({ message: error })
    }
}

export async function updateShortURL(req: Request, res: Response) {
    const shorturl = nanoid(8);
    try {
        const result = await UrlObject.updateOne({ shortID: req.params.url }, {
            shortID: shorturl
        })
    }
    catch (error) {
        return res.status(400).json({ message: error })

    }
}

// Cron Job to sync redis clicks to mongodb every hour

cron.schedule('5 * * * *', async () => {
    console.log('Running Cron Job to sync clicks from Redis to MongoDB');  
    const clicks = await redis.hgetall("clicks");
    for(const shortCode in clicks){
        await UrlObject.updateOne({shortID:shortCode},{
            $push:{
                visitHistory:{
                    $each:Array(parseInt(clicks[shortCode],10)).fill({timeStamp: new Date()})
                }
            }
        })
    }
    await redis.del("clicks");
    console.log('Cron Job Completed');
});

